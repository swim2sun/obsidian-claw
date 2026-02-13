#!/bin/bash
# Usage: ./scripts/release.sh <version>
# Example: ./scripts/release.sh 0.2.0
#
# This script:
# 1. Updates version in manifest.json, package.json, and versions.json
# 2. Commits the version bump
# 3. Creates a git tag
# 4. Pushes to GitHub (triggering the release workflow)

set -e

VERSION=$1

if [ -z "$VERSION" ]; then
  echo "Usage: $0 <version>"
  echo "Example: $0 0.2.0"
  exit 1
fi

# Validate semver format
if ! [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Error: Version must be in semver format (e.g. 0.2.0)"
  exit 1
fi

echo "Releasing version $VERSION..."

# Get minAppVersion from current manifest.json
MIN_APP_VERSION=$(grep -o '"minAppVersion": *"[^"]*"' manifest.json | grep -o '"[0-9.]*"$' | tr -d '"')

# Update manifest.json
cat > manifest.json << EOF
{
  "id": "pi-agent",
  "name": "Pi Agent",
  "version": "$VERSION",
  "minAppVersion": "$MIN_APP_VERSION",
  "description": "An AI coding agent powered by pi-coding-agent for Obsidian. Read, write, edit files, execute bash commands, and use skills.",
  "author": "xiangyang",
  "isDesktopOnly": false
}
EOF

# Update package.json version
sed -i '' "s/\"version\": \"[^\"]*\"/\"version\": \"$VERSION\"/" package.json

# Update versions.json — add the new version entry
# Read existing content and append
python3 -c "
import json
with open('versions.json', 'r') as f:
    versions = json.load(f)
versions['$VERSION'] = '$MIN_APP_VERSION'
with open('versions.json', 'w') as f:
    json.dump(versions, f, indent=2)
    f.write('\n')
"

echo "Updated manifest.json, package.json, versions.json to $VERSION"

# Build to verify
echo "Building..."
pnpm build

# Commit and tag
git add manifest.json package.json versions.json
git commit -m "Release v$VERSION"
git tag "$VERSION"

echo ""
echo "Done! Now push to trigger the release:"
echo "  git push && git push origin $VERSION"
