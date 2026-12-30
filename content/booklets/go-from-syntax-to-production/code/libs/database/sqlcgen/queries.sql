-- name: OnDutyInZone :many
SELECT c.id, c.name, s.started_at
FROM shifts s JOIN couriers c ON c.id = s.courier_id
WHERE s.ended_at IS NULL AND c.zone = @zone
ORDER BY c.id;

-- name: EndShift :execrows
UPDATE shifts SET ended_at = @at WHERE id = @id AND ended_at IS NULL;
