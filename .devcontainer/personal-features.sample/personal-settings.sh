#!/bin/sh
# コンテナ作成後にnodeユーザーで実行される。git configやdotfilesの取り込みなどをここに書く
# 例:
# git config --global commit.gpgsign false
set -eu

npm install -g @anthropic-ai/claude-code
