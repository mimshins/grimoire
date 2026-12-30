-- Where a courier is now: the newest position within the last minutes. Leading
-- with the time, after the courier, lets the search stop at once for a courier
-- who has sent nothing lately, instead of walking their whole history.
CREATE INDEX positions_recent ON positions (courier_id, at DESC, id DESC);
