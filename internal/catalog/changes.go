package catalog

import (
	"context"
	"database/sql"
)

// Changes returns a channel that gets a signal after a write commits or
// the searching state changes, and a func that ends the subscription.
// Writes that only move a download's byte counter are not signalled: a
// download's live bytes are the transfer manager's to report.
func (s *Store) Changes() (<-chan struct{}, func()) { return s.ch.Subscribe() }

func (s *Store) changed() { s.ch.Fire() }

// writer is the single write connection; every write that goes through it
// announces itself once it has committed.
type writer struct {
	*sql.DB
	changed func()
}

func (w *writer) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	res, err := w.DB.ExecContext(ctx, query, args...)
	if err == nil {
		w.changed()
	}
	return res, err
}

func (w *writer) BeginTx(ctx context.Context, opts *sql.TxOptions) (*writeTx, error) {
	tx, err := w.DB.BeginTx(ctx, opts)
	if err != nil {
		return nil, err
	}
	return &writeTx{Tx: tx, changed: w.changed}, nil
}

type writeTx struct {
	*sql.Tx
	changed func()
}

func (t *writeTx) Commit() error {
	err := t.Tx.Commit()
	if err == nil {
		t.changed()
	}
	return err
}

// dbtx is what a helper needs of a transaction, so it takes the write
// transaction as well as a plain one.
type dbtx interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	QueryRowContext(context.Context, string, ...any) *sql.Row
}
