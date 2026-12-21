#!/usr/bin/env bash
# Archives the iPad app for devices without signing it: tools/ios-archive.sh ARCHIVE_PATH [VERSION BUILD_NUMBER]
#
# Signing waits for `xcodebuild -exportArchive`, which signs for App Store distribution.
# An automatically signed archive would need an iOS App Development profile first, and
# Apple issues those only to teams with a registered device. Distribution profiles need
# none. Pull requests and releases both run this script, so a PR proves the release archive.
set -euo pipefail

archive_path="$1"
extra=()
if [ "$#" -ge 3 ]; then
  extra=(MARKETING_VERSION="$2" CURRENT_PROJECT_VERSION="$3")
fi

xcodebuild archive \
  -project ios/App/App.xcodeproj \
  -scheme App \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath "$archive_path" \
  CODE_SIGNING_ALLOWED=NO \
  ${extra[@]+"${extra[@]}"} # Bash 3.2 (macOS /bin/bash) treats an empty array as unset under -u.

app="${archive_path}/Products/Applications/App.app"
if [ ! -f "${app}/Info.plist" ]; then
  echo "::error::The archive has no app at ${app}."
  exit 1
fi
