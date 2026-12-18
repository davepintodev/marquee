package catalog

import "context"

func (s *Store) SetActivityKeep(n int) { s.activityKeep = n }

func (s *Store) SetDownloadsKeep(n int) { s.downloadsKeep = n }

func ProductionQueries() map[string]string {
	notesByTitle, _ := historyNotesQuery("x", nil)
	return map[string]string{
		"TorrentUsers":                torrentUsersSQL,
		"FinishedDownloads by title":  `SELECT ` + downloadColumns + ` FROM downloads d JOIN titles t ON t.id = d.title_id ` + finishedDownloadsByTitleWhere,
		"historyDownloads by title":   historyDownloadsFromStartSQL("x"),
		"MediaFiles":                  mediaFilesSQL,
		"historyNotes by title":       notesByTitle,
		"about_cache prune":           aboutPruneSQL,
		"explore_cache prune":         explorePruneSQL,
		"wanted episodes (monitored)": targetsMonitoredEpisodesSQL,
		"wanted episodes (forced)":    targetsForcedEpisodesSQL,
		"RefreshDue":                  refreshDueSQL,
		"Retryable":                   `SELECT ` + retryableSQL + ` FROM downloads d WHERE d.id = ?`,
	}
}

func (s *Store) ExplainQueryPlan(ctx context.Context, query string, args ...any) ([]string, error) {
	rows, err := s.r.QueryContext(ctx, "EXPLAIN QUERY PLAN "+query, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []string
	for rows.Next() {
		var id, parent, notused int
		var detail string
		if err := rows.Scan(&id, &parent, &notused, &detail); err != nil {
			return nil, err
		}
		out = append(out, detail)
	}
	return out, rows.Err()
}

func (s *Store) PragmaValues(ctx context.Context) (wCache, wTemp, rCache, rTemp int, err error) {
	if err = s.w.QueryRowContext(ctx, `PRAGMA cache_size`).Scan(&wCache); err != nil {
		return
	}
	if err = s.w.QueryRowContext(ctx, `PRAGMA temp_store`).Scan(&wTemp); err != nil {
		return
	}
	if err = s.r.QueryRowContext(ctx, `PRAGMA cache_size`).Scan(&rCache); err != nil {
		return
	}
	err = s.r.QueryRowContext(ctx, `PRAGMA temp_store`).Scan(&rTemp)
	return
}
