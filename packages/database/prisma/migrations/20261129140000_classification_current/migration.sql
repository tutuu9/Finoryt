-- At most one current (not superseded) classification per event, so concurrent review decisions
-- cannot leave an event with two active classifications.
CREATE UNIQUE INDEX "Classification_one_current_per_event" ON "Classification"("eventId") WHERE "supersededAt" IS NULL;