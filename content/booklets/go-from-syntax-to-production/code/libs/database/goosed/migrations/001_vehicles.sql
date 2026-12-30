-- +goose Up
ALTER TABLE couriers ADD COLUMN vehicle text NOT NULL DEFAULT 'bike';

-- +goose Down
ALTER TABLE couriers DROP COLUMN vehicle;
