package catalog

import "time"

// DailyBudget is how many scheduled searches one movie or episode gets a
// day; Search now and the search after a failed download are outside it.
const DailyBudget = 4

// BudgetDay is the key of the day a search counts against: the UTC date.
func BudgetDay(now time.Time) string { return now.UTC().Format(time.DateOnly) }

// NextBudgetDay is when a new budget starts after now.
func NextBudgetDay(now time.Time) time.Time {
	return now.UTC().Truncate(24 * time.Hour).Add(24 * time.Hour)
}

// CountsAgainstBudget reports whether a scheduled search of a target is
// held to the daily budget, which Search now and a follow-up skip.
func CountsAgainstBudget(forced, followUp bool) bool { return !forced && !followUp }

// BudgetSpent reports whether used searches leave none for the day.
func BudgetSpent(used int) bool { return used >= DailyBudget }
