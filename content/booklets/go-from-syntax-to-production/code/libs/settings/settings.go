// Package settings reads three settings of Dispatch with three libraries.
package settings

import (
	"strings"
	"time"

	"github.com/caarlos0/env/v11"
	kjson "github.com/knadh/koanf/parsers/json"
	kenv "github.com/knadh/koanf/providers/env/v2"
	"github.com/knadh/koanf/providers/rawbytes"
	"github.com/knadh/koanf/v2"
	"github.com/spf13/viper"
)

// Config is what all three fill in.
type Config struct {
	Addr          string        `env:"ADDR" envDefault:"127.0.0.1:8080" koanf:"addr" mapstructure:"addr"`
	OfferCouriers int           `env:"OFFER_COURIERS" envDefault:"3" koanf:"offer_couriers" mapstructure:"offer_couriers"`
	OfferTTL      time.Duration `env:"OFFER_TTL" envDefault:"45s" koanf:"offer_ttl" mapstructure:"offer_ttl"`
}

// WithEnv uses github.com/caarlos0/env.
func WithEnv(environ map[string]string) (Config, error) {
	return env.ParseAsWithOptions[Config](env.Options{
		Prefix: "DISPATCH_", Environment: environ,
	})
}

// WithKoanf uses github.com/knadh/koanf: a file, then the environment.
func WithKoanf(file []byte, environ []string) (Config, error) {
	k := koanf.New(".")
	if err := k.Load(rawbytes.Provider(file), kjson.Parser()); err != nil {
		return Config{}, err
	}
	if err := k.Load(kenv.Provider(".", kenv.Opt{
		Prefix: "DISPATCH_",
		TransformFunc: func(name, value string) (string, any) {
			return strings.ToLower(strings.TrimPrefix(name, "DISPATCH_")), value
		},
		EnvironFunc: func() []string { return environ },
	}), nil); err != nil {
		return Config{}, err
	}
	var c Config
	err := k.Unmarshal("", &c)
	return c, err
}

// WithViper uses github.com/spf13/viper: a file, then the environment.
func WithViper(file string) (Config, error) {
	v := viper.New()
	v.SetEnvPrefix("DISPATCH")
	v.AutomaticEnv()
	v.SetConfigType("json")
	if err := v.ReadConfig(strings.NewReader(file)); err != nil {
		return Config{}, err
	}
	var c Config
	err := v.Unmarshal(&c)
	return c, err
}
