package main

import (
	"fmt"
	"strings"
	"testing"
	"time"

	hs "github.com/DerKyberTakt/tn5250-desktop/internal/hostserver"
	"github.com/DerKyberTakt/tn5250-desktop/internal/hostserver/db"
	"github.com/DerKyberTakt/tn5250-desktop/internal/hostserver/db/dbtest"
	"github.com/DerKyberTakt/tn5250-desktop/internal/hostserver/rmtcmd"
	"github.com/DerKyberTakt/tn5250-desktop/internal/hostserver/rmtcmd/rmtcmdtest"
	"github.com/DerKyberTakt/tn5250-desktop/internal/sqlviacl"
)

// testSQL starts fake command and database servers on 127.0.0.1 and registers a session
// connected to them. The database handler is dbHandler; the returned servers record
// what reached them.
func testSQL(t *testing.T, dbHandler dbtest.Handler) (a *App, id string, cmds *rmtcmdtest.Server, dbs *dbtest.Server) {
	t.Helper()
	cmds, err := rmtcmdtest.New("127.0.0.1:0", "TESTUSER", "SECRET1", 2, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cmds.Close() })
	dbs, err = dbtest.New("127.0.0.1:0", "TESTUSER", "SECRET1", 2, dbHandler)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = dbs.Close() })
	o := hs.DialOptions{Host: "127.0.0.1", Port: cmds.Port(), User: "testuser", Password: "SECRET1", IdleTimeout: -1}
	c, err := rmtcmd.Open(o)
	if err != nil {
		t.Fatal(err)
	}
	s := &sqlSession{cmd: c, options: o, naming: sqlviacl.Options{Naming: "sql"}, user: "TESTUSER", results: map[string]*sqlCache{}, header: true}
	s.track(c)
	od := o
	od.Port = dbs.Port()
	d, err := db.Open(db.Options{DialOptions: od, Naming: "sql"})
	if err != nil {
		t.Fatal(err)
	}
	s.db = d
	s.track(d)
	a = &App{}
	st := a.sql()
	id = fmt.Sprintf("sql%d", len(st.sessions)+1)
	st.sessions[id] = s
	return a, id, cmds, dbs
}

// SqlClose must not wait behind a statement that waits for a silent host (audit d3-2).
func TestSqlCloseWhileStatementHangs(t *testing.T) {
	release := make(chan struct{})
	a, id, _, _ := testSQL(t, func(string) any { <-release; return dbtest.Exec{} })
	t.Cleanup(func() { close(release) })
	ran := make(chan error, 1)
	go func() { _, err := a.SqlRun(id, "UPDATE T SET A = 1", 10); ran <- err }()
	time.Sleep(300 * time.Millisecond)
	closed := make(chan struct{})
	go func() { a.SqlClose(id); close(closed) }()
	select {
	case <-closed:
	case <-time.After(5 * time.Second):
		t.Fatal("SqlClose blocked behind the running statement")
	}
	select {
	case err := <-ran:
		if err == nil {
			t.Error("the interrupted statement reported success")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("SqlRun did not return after SqlClose")
	}
}

// A statement the database server may already have executed is never sent again over the
// CL fallback (audit d4-1).
func TestSqlRunDoesNotRerunADroppedStatement(t *testing.T) {
	a, id, cmds, dbs := testSQL(t, func(string) any { return dbtest.Drop{} })
	_, err := a.SqlRun(id, "INSERT INTO PAYMENTS VALUES (1, 100.00)", 10)
	if err == nil || !strings.Contains(err.Error(), "may already have run") {
		t.Fatalf("err = %v", err)
	}
	if got := cmds.Ran(); len(got) != 0 {
		t.Fatalf("the fallback ran %v", got)
	}
	if got := dbs.Prepared(); len(got) != 1 {
		t.Fatalf("the database server saw %v", got)
	}
}

func TestSqlRunQueryStillFallsBack(t *testing.T) {
	a, id, cmds, _ := testSQL(t, func(string) any { return dbtest.Drop{} })
	_, _ = a.SqlRun(id, "SELECT * FROM QIWS.QCUSTCDT", 10)
	if len(cmds.Ran()) == 0 {
		t.Fatal("a read-only query should fall back to the command server")
	}
}

func TestQualifiedJob(t *testing.T) {
	cases := map[string]string{
		"QZDASOINITQUSER     091086": "091086/QUSER/QZDASOINIT", // 10-character name: no blank before the user
		"QPADEV0001RICHARD   012345": "012345/RICHARD/QPADEV0001",
		"MYJOB     RICHARD   012345": "012345/RICHARD/MYJOB",
		"MYJOB RICHARD 012345":       "012345/RICHARD/MYJOB",   // short, blank separated
		"QZDASOINITÄBC£      091086": "091086/ÄBC£/QZDASOINIT", // characters longer than one byte
	}
	for in, want := range cases {
		if got := qualifiedJob(in); got != want {
			t.Errorf("qualifiedJob(%q) = %q, want %q", in, got, want)
		}
	}
}
