# To try it, copy this directory out of the module, then run go mod init,
# git init, a commit, and git tag v1.0.1. Put .git into .dockerignore.
FROM golang:1.27 AS build
WORKDIR /src
COPY . .
ARG VERSION
RUN CGO_ENABLED=0 go build -trimpath \
	-ldflags "-X main.version=$VERSION" -o /nogit .

FROM scratch
COPY --from=build /nogit /nogit
ENTRYPOINT ["/nogit"]
