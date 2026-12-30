// Package money does arithmetic on amounts of money without floating point.
//
// An [Amount] is a whole number of minor units, such as cents, together with
// a [Currency]. Every operation that could overflow, mix currencies, or lose a
// cent either reports an error or says how it rounds.
//
// Version 2 makes [Currency] a closed set: a string no longer converts to it.
//
// The zero Amount is zero money in no particular currency. It can be added to
// an amount of any currency, so it is a ready starting value for a sum.
package money
