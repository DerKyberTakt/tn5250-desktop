package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	hs "github.com/DerKyberTakt/tn5250-desktop/internal/hostserver"
	"github.com/DerKyberTakt/tn5250-desktop/internal/hostserver/db"
	"github.com/DerKyberTakt/tn5250-desktop/internal/hostserver/ifs"
	"github.com/DerKyberTakt/tn5250-desktop/internal/hostserver/rmtcmd"
	"github.com/DerKyberTakt/tn5250-desktop/internal/sqlviacl"
)

// Run SQL Scripts and the Console. SQL goes to the database host server
// (internal/hostserver/db: prepared statements, typed columns, blocks of rows, update
// counts, one round trip each). When that server cannot be reached (not started, port
// blocked) the session falls back to the remote command server: RUNSQL materialises
// the query in QTEMP and CPYTOIMPF + the file server bring it back as CSV
// (internal/sqlviacl explains the mechanics and the limits). CL commands always run on
// the remote command server. SqlInfo tells the page which path a session uses.

// SqlConnectRequest opens a connection for one Run SQL Scripts or Console tab.
type SqlConnectRequest struct {
	Host                string `json:"host"`
	TLS                 bool   `json:"tls"`
	TrustAnyCertificate bool   `json:"trustAnyCertificate"`
	User                string `json:"user"`
	Password            string `json:"password"`
	TimeoutMs           int    `json:"timeoutMs"`
	// Naming is "sql" (schema.table) or "sys" (library/file); DefaultSchema may be empty.
	Naming        string `json:"naming"`
	DefaultSchema string `json:"defaultSchema"`
}

// SqlColumn describes one result column as the host reports it.
type SqlColumn struct {
	Name     string `json:"name"`
	Label    string `json:"label,omitempty"`
	Type     string `json:"type"` // CHAR, VARCHAR, DECIMAL, INTEGER, DATE, ...
	Length   int    `json:"length"`
	Scale    int    `json:"scale"`
	Nullable bool   `json:"nullable"`
	CCSID    int    `json:"ccsid,omitempty"`
}

// SqlMessage is one SQLCA / CL message.
type SqlMessage struct {
	ID       string `json:"id"`       // SQLSTATE, or a CPF/CPD message id
	Code     int    `json:"code"`     // SQLCODE (0 when not SQL)
	Severity int    `json:"severity"` // CL message severity
	Text     string `json:"text"`
}

// SqlResult is the outcome of one statement or command.
type SqlResult struct {
	// "rows" (a result set), "count" (an update count), "none" (ran, nothing to show),
	// "error".
	Kind        string       `json:"kind"`
	Columns     []SqlColumn  `json:"columns,omitempty"`
	Rows        [][]*string  `json:"rows,omitempty"` // nil = SQL NULL
	More        bool         `json:"more"`           // more rows can be fetched with SqlFetch
	Cursor      string       `json:"cursor,omitempty"`
	UpdateCount int          `json:"updateCount"`
	Messages    []SqlMessage `json:"messages"`
	ElapsedMs   int          `json:"elapsedMs"`
}

const defaultPageRows = 500

var errSQLCancelled = errors.New("cancelled")

// sqlCache keeps a materialised result so the page can fetch it page by page.
type sqlCache struct {
	columns   []SqlColumn
	rows      [][]*string
	truncated bool // the query had more rows than sqlviacl.HardCap
}

type sqlSession struct {
	mu  sync.Mutex
	cmd *rmtcmd.Client
	// db is the database server connection; nil when the session runs on the CL
	// fallback, and fallback then says why.
	db       *db.Client
	dbRows   *db.Rows
	fallback string
	// dbAux is a second database connection for the session's own queries (the
	// spooled output of CL commands), so the user's open result set is left alone.
	dbAux   *db.Client
	files   *ifs.Client // opened on first use, with the same sign-on
	options hs.DialOptions
	naming  sqlviacl.Options
	user    string
	seq     int
	results map[string]*sqlCache
	order   []string // cursors, oldest first (a few are kept)
	cancel  atomic.Bool
	// What the database server job said about itself right after sign-on (readRegisters).
	rdb, curSchema, curPath string

	// header is false once this host refused CPYTOIMPF ADDCOLNAM (releases before 7.2).
	header bool
	// paseCCSID is true once the server job was given CCSID 37 for PASE.
	paseCCSID bool
	// socks lists every host-server connection of the session so SqlClose can cut them
	// while a statement holds mu; aborted is set once it did.
	sockMu  sync.Mutex
	socks   []io.Closer
	aborted bool
}

// track registers a connection for abort. After an abort a late connection is closed at once.
func (s *sqlSession) track(c io.Closer) {
	s.sockMu.Lock()
	defer s.sockMu.Unlock()
	if s.aborted {
		_ = c.Close()
		return
	}
	s.socks = append(s.socks, c)
}

// abort closes every connection without taking mu, so a statement waiting for a silent
// host fails at once instead of blocking SqlClose behind it.
func (s *sqlSession) abort() {
	s.sockMu.Lock()
	defer s.sockMu.Unlock()
	s.aborted = true
	for _, c := range s.socks {
		_ = c.Close()
	}
}

type sqlState struct {
	mu       sync.Mutex
	sessions map[string]*sqlSession
	next     int
}

func (a *App) sql() *sqlState {
	a.sqlOnce.Do(func() { a.sqlSt = &sqlState{sessions: map[string]*sqlSession{}} })
	return a.sqlSt
}

func (a *App) sqlSession(id string) (*sqlSession, error) {
	st := a.sql()
	st.mu.Lock()
	defer st.mu.Unlock()
	s := st.sessions[id]
	if s == nil {
		return nil, errors.New("the connection is closed; connect again")
	}
	return s, nil
}

// SqlConnect signs on to the remote command server (every session needs it for CL)
// and then to the database server; when the latter fails the session stays usable on
// the CL fallback. It returns a connection id.
func (a *App) SqlConnect(r SqlConnectRequest) (string, error) {
	o := hs.DialOptions{Host: r.Host, TLS: r.TLS, TrustAnyCertificate: r.TrustAnyCertificate, Timeout: time.Duration(r.TimeoutMs) * time.Millisecond, User: r.User, Password: r.Password}
	c, err := rmtcmd.Open(o)
	if err != nil {
		return "", err
	}
	s := &sqlSession{
		cmd:     c,
		options: o,
		naming:  sqlviacl.Options{Naming: r.Naming, DefaultSchema: r.DefaultSchema},
		user:    strings.ToUpper(strings.TrimSpace(r.User)),
		results: map[string]*sqlCache{},
		header:  true,
	}
	s.track(c)
	if d, err := db.Open(db.Options{DialOptions: o, Naming: r.Naming, DefaultSchema: r.DefaultSchema}); err != nil {
		s.fallback = err.Error()
	} else {
		s.db = d
		s.track(d)
		s.readRegisters()
	}
	st := a.sql()
	st.mu.Lock()
	defer st.mu.Unlock()
	st.next++
	id := fmt.Sprintf("sql%d", st.next)
	st.sessions[id] = s
	return id, nil
}

// readRegisters asks the database server job, once after sign-on and before the user has a
// result open, which relational database this is and what its schema and path are. The tab
// shows them (its title line, its status line, Environment). A host that does not answer
// the question leaves them empty; the session is used as it is.
func (s *sqlSession) readRegisters() {
	rows, data, err := s.db.Query("VALUES (CURRENT SERVER, CURRENT SCHEMA, CURRENT PATH)", 1)
	if err != nil {
		return
	}
	all, err := drainRows(rows, data, 10)
	_ = rows.Close()
	if err != nil || len(all) == 0 || len(all[0]) < 3 {
		return
	}
	value := func(i int) string {
		if all[0][i] == nil {
			return ""
		}
		return strings.TrimSpace(*all[0][i])
	}
	s.rdb, s.curSchema, s.curPath = value(0), value(1), value(2)
}

// SqlClose ends a connection.
func (a *App) SqlClose(id string) {
	st := a.sql()
	st.mu.Lock()
	s := st.sessions[id]
	delete(st.sessions, id)
	st.mu.Unlock()
	if s == nil {
		return
	}
	// A statement waiting for a silent host holds mu: cut the sockets first so it fails,
	// then take mu to close what is left.
	s.abort()
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closeLocked()
}

// closeLocked closes every host-server connection of the session. The caller holds s.mu.
func (s *sqlSession) closeLocked() {
	_ = s.cmd.Close()
	if s.files != nil {
		_ = s.files.Close()
	}
	if s.db != nil {
		_ = s.db.Close()
	}
	if s.dbAux != nil {
		_ = s.dbAux.Close()
	}
}

// SqlConnInfo says how a session talks to the host.
type SqlConnInfo struct {
	// Transport is "database" (the database host server) or "cl" (the RUNSQL /
	// CPYTOIMPF fallback over the remote command server).
	Transport string `json:"transport"`
	// Reason says why the fallback is in use (empty on the database server).
	Reason string `json:"reason,omitempty"`
	// Release ("V7R5M0"), Job (the server job, "name/user/number") and CCSID of the
	// database server job; empty on the fallback.
	Release  string       `json:"release,omitempty"`
	Job      string       `json:"job,omitempty"`
	CCSID    int          `json:"ccsid,omitempty"`
	Warnings []SqlMessage `json:"warnings,omitempty"`
	// Database is the relational database name of the host (CURRENT SERVER); Schema and
	// Path are the job's CURRENT SCHEMA and CURRENT PATH as they were at sign-on. Empty on
	// the fallback, and when the host did not say.
	Database string `json:"database,omitempty"`
	Schema   string `json:"schema,omitempty"`
	Path     string `json:"path,omitempty"`
}

// SqlInfo reports the transport of a session.
func (a *App) SqlInfo(id string) (SqlConnInfo, error) {
	s, err := a.sqlSession(id)
	if err != nil {
		return SqlConnInfo{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil {
		return SqlConnInfo{Transport: "cl", Reason: s.fallback}, nil
	}
	at := s.db.Attributes()
	info := SqlConnInfo{Transport: "database", Release: at.Release, Job: qualifiedJob(at.JobID), CCSID: int(at.CCSID), Database: s.rdb, Schema: s.curSchema, Path: s.curPath}
	for _, w := range s.db.Warnings {
		info.Warnings = append(info.Warnings, dbMessage(w))
	}
	return info, nil
}

// qualifiedJob turns the server's 26-character job id (name, user, number) into
// IBM's qualified form number/user/name, the one WRKJOB and the SQL services show.
func qualifiedJob(id string) string {
	// The id is fixed width: name(10) user(10) number(6). A 10-character name leaves no
	// blank before the user, so splitting on blanks would get it wrong.
	// Counted in characters, not bytes: # $ @ in a name are other characters, some of them
	// longer than one byte, on a host whose job CCSID is not 37.
	if r := []rune(id); len(r) >= 26 {
		return string(r[20:26]) + "/" + strings.TrimSpace(string(r[10:20])) + "/" + strings.TrimSpace(string(r[:10]))
	}
	f := strings.Fields(id)
	if len(f) != 3 {
		return strings.Join(f, "/")
	}
	return f[2] + "/" + f[1] + "/" + f[0]
}

// SqlCancel stops the running statement: on the database server with a CANCEL from a
// second connection (the statement ends with an SQL error); on the fallback between
// its steps, the host command of the moment finishing on the host.
func (a *App) SqlCancel(id string) {
	s, err := a.sqlSession(id)
	if err != nil {
		return
	}
	s.cancel.Store(true)
	if d := s.db; d != nil {
		go func() { _ = d.Cancel() }()
	}
}

// SqlRun runs one SQL statement; at most maxRows rows come back in the first block.
func (a *App) SqlRun(id string, statement string, maxRows int) (SqlResult, error) {
	s, err := a.sqlSession(id)
	if err != nil {
		return SqlResult{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cancel.Store(false)
	if maxRows <= 0 {
		maxRows = defaultPageRows
	}
	start := time.Now()
	stmt := strings.TrimSpace(statement)
	if s.db != nil {
		out, err := s.runDB(stmt, maxRows, start)
		if err == nil {
			return out, nil
		}
		// The database connection is gone: give it up. A query can safely go again on the
		// fallback; any other statement may already have run on the host, so it is never
		// sent a second time (audit d4-1).
		s.dropDB(err)
		if sqlviacl.Classify(stmt) != sqlviacl.Query {
			return SqlResult{}, a.sqlFail(id, s, fmt.Errorf("the statement may already have run on the host (the database server connection failed after it was sent), check before running it again: %w", err))
		}
	}
	if sqlviacl.Classify(stmt) == sqlviacl.Query {
		out, err := s.query(stmt, maxRows, start)
		return out, a.sqlFail(id, s, err)
	}
	cmd, err := sqlviacl.RunSQL(stmt, s.naming)
	if err != nil {
		return failed(err, start), nil
	}
	res, err := s.cmd.Run(cmd)
	if err != nil {
		return SqlResult{}, a.sqlFail(id, s, err)
	}
	out := SqlResult{Kind: "none", Messages: messagesOf(res), ElapsedMs: elapsed(start)}
	if res.Failed() {
		out.Kind = "error"
		if len(out.Messages) == 0 {
			out.Messages = []SqlMessage{{Text: res.Err().Error()}}
		}
	}
	return out, nil
}

// SqlFetch continues a materialised result: the cursor is "<table>:<offset>".
func (a *App) SqlFetch(id string, cursor string, maxRows int) (SqlResult, error) {
	s, err := a.sqlSession(id)
	if err != nil {
		return SqlResult{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if maxRows <= 0 {
		maxRows = defaultPageRows
	}
	if cursor == dbCursor {
		out, err := s.fetchDB(time.Now())
		return out, a.sqlFail(id, s, err)
	}
	table, offsetText, ok := strings.Cut(cursor, ":")
	offset, _ := strconv.Atoi(offsetText)
	c := s.results[table]
	if !ok || c == nil {
		return SqlResult{}, errors.New("that result is no longer available; run the query again")
	}
	return c.page(table, offset, maxRows, time.Now(), nil), nil
}

// CmdRun runs a CL command through the remote command server of the same sign-on.
func (a *App) CmdRun(id string, command string) (SqlResult, error) {
	s, err := a.sqlSession(id)
	if err != nil {
		return SqlResult{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	start := time.Now()
	res, err := s.cmd.Run(command)
	if err != nil {
		return SqlResult{}, a.sqlFail(id, s, err)
	}
	out := SqlResult{Kind: "none", Messages: messagesOf(res), ElapsedMs: elapsed(start)}
	if res.Failed() {
		out.Kind = "error"
		if len(out.Messages) == 0 {
			out.Messages = []SqlMessage{{Text: res.Err().Error()}}
		}
	}
	// What the command printed: in a server job a display command has no screen,
	// so its output is a spooled file; bring it back as rows.
	cols, rows, notes := s.captureSpool()
	if len(rows) > 0 {
		out.Columns, out.Rows = cols, rows
		if out.Kind == "none" {
			out.Kind = "rows"
		}
	}
	out.Messages = append(out.Messages, notes...)
	out.ElapsedMs = elapsed(start)
	return out, nil
}

// maxCollectedRows bounds the rows read into memory from a host that keeps sending: the
// user's own result is paged and capped elsewhere (sqlviacl.HardCap).
const maxCollectedRows = 1000000

// drainRows reads the rest of a result into memory, failing with a clear error when the
// host sends more than maxCollectedRows rows.
func drainRows(rows *db.Rows, first [][]*string, limit int) ([][]*string, error) {
	all := first
	for !rows.Done {
		if len(all) > limit {
			_ = rows.Close()
			return nil, fmt.Errorf("the host sent more than %d rows; stopped", limit)
		}
		d, err := rows.Next()
		if err != nil {
			return nil, err
		}
		all = append(all, d...)
	}
	return all, nil
}

// aux opens (once) the session's second database connection.
func (s *sqlSession) aux() (*db.Client, error) {
	if s.dbAux != nil {
		return s.dbAux, nil
	}
	c, err := db.Open(db.Options{DialOptions: s.options, Naming: "sql"})
	if err != nil {
		return nil, err
	}
	s.dbAux = c
	s.track(c)
	return c, nil
}

// auxAll runs a query on the second connection and returns every row.
func (s *sqlSession) auxAll(sql string) ([][]*string, error) {
	c, err := s.aux()
	if err != nil {
		return nil, err
	}
	rows, data, err := c.Query(sql, 1000)
	if err != nil {
		var e *db.Error
		if !errors.As(err, &e) {
			// The connection itself failed: forget it, the next call reconnects.
			_ = c.Close()
			s.dbAux = nil
		}
		return nil, err
	}
	all, err := drainRows(rows, data, maxCollectedRows)
	if err != nil {
		return nil, err
	}
	_ = rows.Close()
	return all, nil
}

// captureSpool lists the spooled files of the remote command server job (they can
// only come from the command that just ran: earlier ones were deleted here), reads
// each through SYSTOOLS.SPOOLED_FILE_DATA and deletes it. It needs the database
// server; on the CL fallback the output stays in the job's spooled files.
func (s *sqlSession) captureSpool() (cols []SqlColumn, rows [][]*string, notes []SqlMessage) {
	if s.db == nil {
		return nil, nil, nil
	}
	parts := strings.Fields(s.cmd.JobName())
	if len(parts) != 3 {
		return nil, nil, nil
	}
	job := parts[2] + "/" + parts[1] + "/" + parts[0]
	list, err := s.auxAll("SELECT SPOOLED_FILE_NAME, FILE_NUMBER FROM TABLE(QSYS2.SPOOLED_FILE_INFO(JOB_NAME => '" + job + "')) ORDER BY FILE_NUMBER")
	if err != nil {
		// Older release without SPOOLED_FILE_INFO: the (slower) output queue view.
		list, err = s.auxAll("SELECT SPOOLED_FILE_NAME, FILE_NUMBER FROM QSYS2.OUTPUT_QUEUE_ENTRIES_BASIC WHERE JOB_NAME = '" + job + "' ORDER BY FILE_NUMBER")
	}
	if err != nil {
		return nil, nil, []SqlMessage{{Text: "the command's spooled output could not be listed: " + err.Error()}}
	}
	for _, f := range list {
		if len(f) < 2 || f[0] == nil || f[1] == nil {
			continue
		}
		name, num := strings.TrimSpace(*f[0]), strings.TrimSpace(*f[1])
		data, err := s.auxAll(fmt.Sprintf("SELECT SPOOLED_DATA FROM TABLE(SYSTOOLS.SPOOLED_FILE_DATA(JOB_NAME => '%s', SPOOLED_FILE_NAME => '%s', SPOOLED_FILE_NUMBER => %s)) ORDER BY ORDINAL_POSITION", job, name, num))
		if err != nil {
			notes = append(notes, SqlMessage{Text: fmt.Sprintf("spooled file %s (%s) could not be read: %s", name, num, err.Error())})
			continue
		}
		if len(list) > 1 {
			if len(rows) > 0 {
				rows = append(rows, []*string{nil})
			}
			hdr := fmt.Sprintf("---- %s (%s)", name, num)
			rows = append(rows, []*string{&hdr})
		}
		rows = append(rows, data...)
		where := "shown here and deleted from the server job"
		if res, err := s.cmd.Run(fmt.Sprintf("DLTSPLF FILE(%s) JOB(%s) SPLNBR(%s)", name, job, num)); err != nil || res.Failed() {
			where = "shown here; it is still in the server job's output queue"
		}
		notes = append(notes, SqlMessage{Text: fmt.Sprintf("Output: spooled file %s, %d lines, %s.", name, len(data), where)})
	}
	if len(rows) > 0 {
		cols = []SqlColumn{{Name: "OUTPUT", Type: "VARCHAR", Length: 378}}
	}
	return cols, rows, notes
}

// QshRun runs a Qshell command line with its output sent to a stream file and read
// back; the output lines come back as rows of one column.
func (a *App) QshRun(id string, command string) (SqlResult, error) {
	s, err := a.sqlSession(id)
	if err != nil {
		return SqlResult{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	start := time.Now()
	stmf := s.tempFile("txt")
	res, err := s.cmd.Run(sqlviacl.QshCommand(command, stmf))
	if err != nil {
		return SqlResult{}, a.sqlFail(id, s, err)
	}
	out := SqlResult{Kind: "none", Messages: messagesOf(res), ElapsedMs: elapsed(start)}
	if data, ccsid, readErr := s.readAndRemove(stmf); readErr == nil {
		out.Rows = sqlviacl.Lines(sqlviacl.StreamText(data, ccsid))
		if len(out.Rows) > 0 {
			out.Kind = "rows"
			out.Columns = []SqlColumn{{Name: "output", Type: "VARCHAR"}}
		}
	} else if !ifs.IsNotFound(readErr) {
		out.Messages = append(out.Messages, SqlMessage{Text: "the command's output could not be read: " + readErr.Error()})
	}
	if res.Failed() {
		out.Kind = "error"
		if len(out.Messages) == 0 {
			out.Messages = []SqlMessage{{Text: res.Err().Error()}}
		}
	}
	out.ElapsedMs = elapsed(start)
	return out, nil
}

// PaseRun runs a PASE command line (/QOpenSys/usr/bin/sh through QP2SHELL, the open-source
// packages on PATH) with its output sent to a stream file and read back. PASE refuses a
// job whose CCSID is 65535: when the first run says so, the server job gets CCSID 37 and
// the line runs again.
func (a *App) PaseRun(id string, command string) (SqlResult, error) {
	s, err := a.sqlSession(id)
	if err != nil {
		return SqlResult{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	start := time.Now()
	stmf := s.tempFile("txt")
	res, err := s.cmd.Run(sqlviacl.PaseCommand(command, stmf))
	if err != nil {
		return SqlResult{}, a.sqlFail(id, s, err)
	}
	if res.Failed() && !s.paseCCSID && mentionsCCSID65535(res) {
		if r2, err2 := s.cmd.Run("CHGJOB CCSID(37)"); err2 == nil && !r2.Failed() {
			s.paseCCSID = true
			if res, err = s.cmd.Run(sqlviacl.PaseCommand(command, stmf)); err != nil {
				return SqlResult{}, a.sqlFail(id, s, err)
			}
		}
	}
	out := SqlResult{Kind: "none", Messages: messagesOf(res), ElapsedMs: elapsed(start)}
	if data, ccsid, readErr := s.readAndRemove(stmf); readErr == nil {
		rows, exit := sqlviacl.PaseExit(sqlviacl.Lines(sqlviacl.StreamText(data, ccsid)))
		out.Rows = rows
		if len(out.Rows) > 0 {
			out.Kind = "rows"
			out.Columns = []SqlColumn{{Name: "output", Type: "VARCHAR"}}
		}
		if exit != "" && exit != "0" {
			out.Kind = "error"
			out.Messages = append(out.Messages, SqlMessage{Text: "the command ended with exit status " + exit})
		}
	} else if !ifs.IsNotFound(readErr) {
		out.Messages = append(out.Messages, SqlMessage{Text: "the command's output could not be read: " + readErr.Error()})
	}
	if res.Failed() {
		out.Kind = "error"
		if len(out.Messages) == 0 {
			out.Messages = []SqlMessage{{Text: res.Err().Error()}}
		}
	}
	out.ElapsedMs = elapsed(start)
	return out, nil
}

// mentionsCCSID65535 tells the PASE refusal of a job without a code page from other failures.
func mentionsCCSID65535(res *rmtcmd.Result) bool {
	for _, m := range res.Messages {
		if strings.Contains(m.Text, "65535") {
			return true
		}
	}
	return false
}

// --- the database server path ------------------------------------------------------

// dbCursor is the cursor the page hands back to fetch the next block of the open
// result on the database server (one result is open at a time).
const dbCursor = "db"

// runDB runs a statement on the database server. A *db.Error (the host refused the
// statement) becomes an "error" result; any other error means the connection itself
// failed and the caller falls back.
func (s *sqlSession) runDB(stmt string, maxRows int, start time.Time) (SqlResult, error) {
	if sqlviacl.Classify(stmt) == sqlviacl.Query {
		rows, data, err := s.db.Query(stmt, maxRows)
		if err != nil {
			return dbFailure(err, start)
		}
		s.dbRows = rows
		return s.dbPage(data, start), nil
	}
	s.dbRows = nil
	res, err := s.db.Exec(stmt)
	if err != nil {
		return dbFailure(err, start)
	}
	out := SqlResult{Kind: "none", UpdateCount: res.UpdateCount, ElapsedMs: elapsed(start), Messages: []SqlMessage{}}
	if isDML(stmt) {
		out.Kind = "count"
	}
	for _, m := range res.Messages {
		out.Messages = append(out.Messages, dbMessage(m))
	}
	return out, nil
}

// fetchDB brings the next block of the open result.
func (s *sqlSession) fetchDB(start time.Time) (SqlResult, error) {
	if s.db == nil || s.dbRows == nil {
		return SqlResult{}, errors.New("that result is no longer available; run the query again")
	}
	data, err := s.dbRows.Next()
	if err != nil {
		var e *db.Error
		if errors.As(err, &e) {
			return dbFailureResult(e, start), nil
		}
		s.dropDB(err)
		return SqlResult{}, err
	}
	return s.dbPage(data, start), nil
}

// dbPage is a block of rows as the page shows it.
func (s *sqlSession) dbPage(data [][]*string, start time.Time) SqlResult {
	rows := s.dbRows
	out := SqlResult{Kind: "rows", Rows: data, ElapsedMs: elapsed(start), Messages: []SqlMessage{}}
	if out.Rows == nil {
		out.Rows = [][]*string{}
	}
	for _, c := range rows.Columns {
		out.Columns = append(out.Columns, SqlColumn{Name: c.Name, Type: c.Type, Length: c.Length, Scale: c.Scale, Nullable: c.Nullable, CCSID: int(c.CCSID)})
	}
	for _, m := range rows.Messages {
		out.Messages = append(out.Messages, dbMessage(m))
	}
	rows.Messages = nil
	if !rows.Done {
		out.More = true
		out.Cursor = dbCursor
	} else {
		_ = rows.Close()
	}
	return out
}

func dbFailure(err error, start time.Time) (SqlResult, error) {
	var e *db.Error
	if errors.As(err, &e) {
		return dbFailureResult(e, start), nil
	}
	return SqlResult{}, err
}

func dbFailureResult(e *db.Error, start time.Time) SqlResult {
	return SqlResult{Kind: "error", Messages: []SqlMessage{dbMessage(e.Message)}, ElapsedMs: elapsed(start)}
}

func dbMessage(m db.Message) SqlMessage {
	out := SqlMessage{ID: m.ID, Code: int(m.SQLCode), Text: m.Text}
	if out.ID == "" && m.SQLState != "" {
		out.ID = m.SQLState
	}
	return out
}

// dropDB gives up the database server after a connection failure; the session goes
// on with the fallback and SqlInfo says why.
func (s *sqlSession) dropDB(err error) {
	if s.db != nil {
		_ = s.db.Close()
	}
	s.db, s.dbRows = nil, nil
	s.fallback = "the database server connection failed: " + err.Error()
}

// isDML tells whether a statement changes rows, so its update count is worth showing.
func isDML(stmt string) bool {
	f := strings.Fields(strings.ToUpper(stmt))
	if len(f) == 0 {
		return false
	}
	switch f[0] {
	case "INSERT", "UPDATE", "DELETE", "MERGE", "TRUNCATE":
		return true
	}
	return false
}

// --- the query path (CL fallback) ---------------------------------------------------

// query materialises a SELECT into QTEMP, exports it as CSV, reads the file over the
// IFS and keeps the rows for paging. The QTEMP tables and the file are removed again
// whatever happens.
func (s *sqlSession) query(stmt string, maxRows int, start time.Time) (SqlResult, error) {
	s.seq++
	table := fmt.Sprintf("TN5250Q%d", s.seq)
	meta := table + "M"
	stmf := s.tempFile("csv")
	defer func() {
		_, _ = s.cmd.Run(sqlviacl.Drop(table))
		_, _ = s.cmd.Run(sqlviacl.Drop(meta))
	}()

	cmd, err := sqlviacl.Materialise(stmt, table, sqlviacl.HardCap, s.naming)
	if err != nil {
		return failed(err, start), nil
	}
	res, err := s.cmd.Run(cmd)
	if err != nil {
		return SqlResult{}, err
	}
	if res.Failed() {
		return failedResult(res, start), nil
	}
	if s.cancel.Load() {
		return SqlResult{}, errSQLCancelled
	}

	// Export with a header row; a host that does not know ADDCOLNAM gets the plain form
	// and the names come from the catalogue.
	data, exportMsgs, err := s.export(table, stmf)
	if err != nil {
		return SqlResult{}, err
	}
	if data == nil {
		return SqlResult{Kind: "error", Messages: exportMsgs, ElapsedMs: elapsed(start)}, nil
	}
	names, rows, err := sqlviacl.ParseCSV(data, s.header)
	if err != nil {
		return failed(err, start), nil
	}
	if s.cancel.Load() {
		return SqlResult{}, errSQLCancelled
	}

	// Column types from the catalogue of the QTEMP table (best effort: a failure here
	// only costs the type labels).
	var columns []SqlColumn
	var notes []SqlMessage
	if cols, err := s.metadata(table, meta); err == nil && len(cols) > 0 {
		for _, c := range cols {
			columns = append(columns, SqlColumn{Name: c.Name, Type: c.Type, Length: c.Length, Scale: c.Scale, Nullable: c.Nullable, CCSID: c.CCSID})
		}
	} else if err != nil {
		notes = append(notes, SqlMessage{Text: "column types not available: " + err.Error()})
	}
	width := 0
	for _, r := range rows {
		if len(r) > width {
			width = len(r)
		}
	}
	if len(names) > width {
		width = len(names)
	}
	if len(columns) > width {
		width = len(columns)
	}
	for len(columns) < width {
		columns = append(columns, SqlColumn{Type: "CHAR"})
	}
	for i := range columns {
		if i < len(names) && names[i] != "" {
			columns[i].Name = names[i]
		}
		if columns[i].Name == "" {
			columns[i].Name = fmt.Sprintf("COL%d", i+1)
		}
	}
	for i, r := range rows {
		for len(r) < width {
			r = append(r, nil)
		}
		rows[i] = r
	}
	c := &sqlCache{columns: columns, rows: rows}
	if len(c.rows) > sqlviacl.HardCap {
		c.rows = c.rows[:sqlviacl.HardCap]
		c.truncated = true
	}
	s.keep(table, c)
	return c.page(table, 0, maxRows, start, notes), nil
}

// export runs CPYTOIMPF and reads the file. A nil data with messages means the export
// failed on the host.
func (s *sqlSession) export(table, stmf string) ([]byte, []SqlMessage, error) {
	for {
		res, err := s.cmd.Run(sqlviacl.Export(table, stmf, s.header))
		if err != nil {
			return nil, nil, err
		}
		if res.Failed() {
			if s.header && commandRejected(res) {
				s.header = false
				continue
			}
			return nil, messagesOf(res), nil
		}
		data, _, err := s.readAndRemove(stmf)
		if err != nil {
			return nil, nil, fmt.Errorf("reading the result file %s: %w", stmf, err)
		}
		return data, nil, nil
	}
}

func (s *sqlSession) metadata(table, meta string) ([]sqlviacl.Column, error) {
	res, err := s.cmd.Run(sqlviacl.MetadataQuery(table, meta))
	if err != nil {
		return nil, err
	}
	if res.Failed() {
		return nil, res.Err()
	}
	stmf := s.tempFile("csv")
	data, msgs, err := s.export(meta, stmf)
	if err != nil {
		return nil, err
	}
	if data == nil {
		if len(msgs) > 0 {
			return nil, errors.New(msgs[len(msgs)-1].Text)
		}
		return nil, errors.New("the catalogue copy failed")
	}
	names, rows, err := sqlviacl.ParseCSV(data, s.header)
	if err != nil {
		return nil, err
	}
	return sqlviacl.ParseColumns(names, rows), nil
}

// commandRejected tells whether the host did not understand the command itself (an
// unknown keyword on an older release), as opposed to the command failing.
func commandRejected(res *rmtcmd.Result) bool {
	for _, m := range res.Messages {
		if sqlviacl.IsCommandError(m.ID) {
			return true
		}
	}
	return false
}

func (s *sqlSession) tempFile(ext string) string {
	s.seq++
	return fmt.Sprintf("/tmp/tn5250-%s-%d-%d.%s", strings.ToLower(s.user), os.Getpid(), s.seq, ext)
}

// readAndRemove downloads a stream file over the file server and deletes it; the file's
// data CCSID comes back as the server tags it (0 = unknown).
func (s *sqlSession) readAndRemove(p string) ([]byte, uint16, error) {
	if s.files == nil {
		c, err := ifs.Open(s.options)
		if err != nil {
			return nil, 0, fmt.Errorf("file server: %w", err)
		}
		s.files = c
		s.track(c)
	}
	data, ccsid, _, err := s.files.ReadAll(p, streamFileMax)
	_ = s.files.Remove(p, false)
	if err != nil {
		return nil, 0, err
	}
	return data, ccsid, nil
}

// streamFileMax caps what a command's output file is read back as (256 MB).
const streamFileMax = 256 << 20

// keep remembers a result for paging, forgetting the oldest beyond a few.
func (s *sqlSession) keep(table string, c *sqlCache) {
	s.results[table] = c
	s.order = append(s.order, table)
	for len(s.order) > 4 {
		delete(s.results, s.order[0])
		s.order = s.order[1:]
	}
}

func (c *sqlCache) page(table string, offset, maxRows int, start time.Time, notes []SqlMessage) SqlResult {
	if offset < 0 {
		offset = 0
	}
	if offset > len(c.rows) {
		offset = len(c.rows)
	}
	end := offset + maxRows
	if end > len(c.rows) {
		end = len(c.rows)
	}
	out := SqlResult{Kind: "rows", Columns: c.columns, Rows: c.rows[offset:end], Messages: append([]SqlMessage{}, notes...), ElapsedMs: elapsed(start)}
	if out.Rows == nil {
		out.Rows = [][]*string{}
	}
	if end < len(c.rows) {
		out.More = true
		out.Cursor = table + ":" + strconv.Itoa(end)
	} else if c.truncated {
		out.Messages = append(out.Messages, SqlMessage{Text: fmt.Sprintf("Only the first %d rows were fetched; add a WHERE or FETCH FIRST clause for the rest.", sqlviacl.HardCap)})
	}
	return out
}

// --- helpers ------------------------------------------------------------------------

func elapsed(start time.Time) int { return int(time.Since(start) / time.Millisecond) }

func failed(err error, start time.Time) SqlResult {
	return SqlResult{Kind: "error", Messages: []SqlMessage{{Text: err.Error()}}, ElapsedMs: elapsed(start)}
}

func failedResult(res *rmtcmd.Result, start time.Time) SqlResult {
	out := SqlResult{Kind: "error", Messages: messagesOf(res), ElapsedMs: elapsed(start)}
	if len(out.Messages) == 0 {
		out.Messages = []SqlMessage{{Text: res.Err().Error()}}
	}
	return out
}

// messagesOf maps the job's messages to the page's shape; an SQLnnnn message id
// carries its SQLCODE as a negative number, the way the SQLCA reports it.
func messagesOf(res *rmtcmd.Result) []SqlMessage {
	out := make([]SqlMessage, 0, len(res.Messages))
	for _, m := range res.Messages {
		code := 0
		if strings.HasPrefix(m.ID, "SQL") && len(m.ID) == 7 {
			if n, err := strconv.Atoi(m.ID[3:]); err == nil {
				code = -n
			}
		}
		out = append(out, SqlMessage{ID: m.ID, Code: code, Severity: int(m.Severity), Text: m.Text})
	}
	return out
}
