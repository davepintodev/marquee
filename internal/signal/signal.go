// Package signal fans one "something changed" nudge out to any number of
// listeners without ever blocking the one who nudges.
package signal

import "sync"

// Bus delivers nudges. The zero value is ready.
type Bus struct {
	mu   sync.Mutex
	subs map[chan struct{}]struct{}
}

// Subscribe returns a channel that gets a signal after each Fire, and a
// func that ends the subscription. Signals coalesce: a listener busy for a
// while finds one waiting, not one per Fire.
func (b *Bus) Subscribe() (<-chan struct{}, func()) {
	ch := make(chan struct{}, 1)
	b.mu.Lock()
	if b.subs == nil {
		b.subs = map[chan struct{}]struct{}{}
	}
	b.subs[ch] = struct{}{}
	b.mu.Unlock()
	return ch, func() {
		b.mu.Lock()
		delete(b.subs, ch)
		b.mu.Unlock()
	}
}

func (b *Bus) Fire() {
	b.mu.Lock()
	defer b.mu.Unlock()
	for ch := range b.subs {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}
