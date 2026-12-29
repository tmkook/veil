# Source from the project root. Sparkle's official SwiftPM artifact and checksum.
sparkleVersion=2.11.1
sparkleSHA=a2117a9371eae8058cee212525e16c0613b553ab068e66e70642e3b0a3ef9628
sparkleDir="$PWD/.data/sparkle-$sparkleVersion"
mkdir -p "$sparkleDir"
if [[ ! -f "$sparkleDir/sparkle.zip" ]]; then
  curl -fLsS --retry 2 "https://github.com/sparkle-project/Sparkle/releases/download/$sparkleVersion/Sparkle-for-Swift-Package-Manager.zip" -o "$sparkleDir/sparkle.part"
  mv "$sparkleDir/sparkle.part" "$sparkleDir/sparkle.zip"
fi
echo "$sparkleSHA  $sparkleDir/sparkle.zip" | shasum -a 256 -c -
ditto -x -k "$sparkleDir/sparkle.zip" "$stage/sparkle"
