#!/bin/sh
# The bug of chapter 29: the shell stays process 1 and keeps the signal.
# The demonstration mounts this script and dispatchd into the Postgres image
# and starts /bin/sh with /start.sh as its argument.
export DISPATCH_ADDR=:8080
/dispatchd
echo "dispatchd ended with $?"
