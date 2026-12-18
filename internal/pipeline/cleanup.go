package pipeline

import (
	"context"
	"sync"
	"time"
)

const cleanupShutdownTimeout = 30 * time.Second

type torrentCleanup struct {
	downloadID string
	torrentID  int
	deleter    TorrentDeleter
}

type cleanupQueue struct {
	mu       sync.Mutex
	wake     chan struct{}
	torrents map[int]torrentCleanup
	refresh  *live
}

func (m *Manager) enqueueCleanup(torrent torrentCleanup, refresh *live) {
	deleteTorrent := torrent.torrentID != 0 && torrent.deleter != nil
	refreshLibrary := refresh != nil && refresh.jf != nil
	if !deleteTorrent && !refreshLibrary {
		return
	}

	q := &m.cleanup
	q.mu.Lock()
	if deleteTorrent {
		q.torrents[torrent.torrentID] = torrent
	}
	if refreshLibrary {
		q.refresh = refresh
	}
	q.mu.Unlock()
	select {
	case q.wake <- struct{}{}:
	default:
	}
}

func (q *cleanupQueue) take() (torrentCleanup, *live) {
	q.mu.Lock()
	defer q.mu.Unlock()
	var torrent torrentCleanup
	for id, job := range q.torrents {
		torrent = job
		delete(q.torrents, id)
		break
	}
	refresh := q.refresh
	q.refresh = nil
	return torrent, refresh
}

func (m *Manager) workCleanup(ctx context.Context, producersDone <-chan struct{}) {
	for ctx.Err() == nil {
		torrent, refresh := m.cleanup.take()
		if torrent.deleter != nil || refresh != nil {
			if torrent.deleter != nil {
				m.deleteTorrent(ctx, torrent.downloadID, torrent.torrentID, torrent.deleter)
			}
			if refresh != nil {
				m.refreshJellyfin(ctx, refresh)
			}
			continue
		}
		if producersDone == nil {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-producersDone:
			producersDone = nil
		case <-m.cleanup.wake:
		}
	}
}
