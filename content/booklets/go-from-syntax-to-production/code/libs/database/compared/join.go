package compared

import "gorm.io/gorm/clause"

var clauseCourier = clause.InnerJoin.Association("Courier")
