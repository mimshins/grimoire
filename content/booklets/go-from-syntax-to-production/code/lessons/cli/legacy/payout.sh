#!/bin/sh
# Stands in for Marit's payout.py.
[ "$1" = --zone ] && zone=$2 || zone=${1#--zone=}
[ -n "$zone" ] || { echo "which zone?" >&2; exit 3; }
echo "payments for zone [$zone]"
