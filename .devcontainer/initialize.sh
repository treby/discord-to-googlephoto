#!/usr/bin/env bash
# ホスト側で実行される。personal-features が無ければ雛形から生成する
set -eu

cd "$(dirname "$0")"
if [ ! -d personal-features ]; then
  cp -R personal-features.sample personal-features
fi
