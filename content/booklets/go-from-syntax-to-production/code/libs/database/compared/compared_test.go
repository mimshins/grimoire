//go:build integration

package compared

import (
	"testing"

	"example.com/libs/database/dburl"
	"example.com/libs/database/sqlcgen/db"
	"github.com/jackc/pgx/v5"
	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/jmoiron/sqlx"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

// Twelve couriers are on duty in the north in the seeded database.
const inTheNorth = 12

func TestSqlx(t *testing.T) {
	db, err := sqlx.Open("pgx", dburl.Get())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	couriers, err := WithSqlx(t.Context(), db, "north")
	if err != nil || len(couriers) != inTheNorth {
		t.Errorf("%d couriers, %v", len(couriers), err)
	}
}

func TestSqlc(t *testing.T) {
	conn, err := pgx.Connect(t.Context(), dburl.Get())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.Close(t.Context()) }()
	couriers, err := db.New(conn).OnDutyInZone(t.Context(), "north")
	if err != nil || len(couriers) != inTheNorth {
		t.Errorf("%d couriers, %v", len(couriers), err)
	}
}

func openGORM(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(postgres.Open(dburl.Get()))
	if err != nil {
		t.Fatal(err)
	}
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = pool.Close() })
	return db
}

func TestGORM(t *testing.T) {
	shifts, err := WithGORM(t.Context(), openGORM(t), "north")
	if err != nil || len(shifts) != inTheNorth || shifts[0].Courier.Zone != "north" {
		t.Errorf("%d shifts, %v", len(shifts), err)
	}
}

// The customer takes back the tip, and GORM leaves it where it is.
func TestGORMSkipsZeroes(t *testing.T) {
	sql := openGORM(t).ToSQL(func(tx *gorm.DB) *gorm.DB {
		return tx.Model(&Order{ID: 1048197}).
			Updates(Order{FoodMinor: 3600, TipMinor: 0})
	})
	const want = `UPDATE "orders" SET "food_minor"=3600 WHERE "id" = 1048197`
	if sql != want {
		t.Errorf("got  %s\nwant %s", sql, want)
	}
	sql = openGORM(t).ToSQL(func(tx *gorm.DB) *gorm.DB {
		return tx.Model(&Order{ID: 1048197}).Select("FoodMinor", "TipMinor").
			Updates(Order{FoodMinor: 3600, TipMinor: 0})
	})
	const both = `UPDATE "orders" SET "food_minor"=3600,"tip_minor"=0 WHERE "id" = 1048197`
	if sql != both {
		t.Errorf("got  %s\nwant %s", sql, both)
	}
}
