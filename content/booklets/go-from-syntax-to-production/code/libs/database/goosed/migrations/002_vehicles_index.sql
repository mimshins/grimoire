-- +goose NO TRANSACTION
-- +goose Up
CREATE INDEX CONCURRENTLY couriers_vehicle ON couriers (vehicle);

-- +goose Down
DROP INDEX CONCURRENTLY couriers_vehicle;
