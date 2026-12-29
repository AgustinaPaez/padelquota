# Sube a la rama "datos" (un solo commit) solo el archivo de la zona leída, sin pisar las demás.
set -e
ARCHIVO=$(node -p "require('./zonas.json')[process.env.ZONA].archivo")
[ -f "docs/$ARCHIVO" ] || exit 0
cp "docs/$ARCHIVO" /tmp/zona.json
git config user.name github-actions
git config user.email github-actions@users.noreply.github.com
for intento in 1 2 3 4 5; do
  export GIT_INDEX_FILE=/tmp/indice.$intento
  ANTERIOR=$(git ls-remote origin refs/heads/datos | cut -f1)
  if [ -n "$ANTERIOR" ]; then git fetch -q --depth 1 origin datos; git read-tree FETCH_HEAD; fi
  git update-index --add --cacheinfo "100644,$(git hash-object -w /tmp/zona.json),$ARCHIVO"
  COMMIT=$(git commit-tree "$(git write-tree)" -m datos)
  git push -q --force-with-lease="refs/heads/datos:$ANTERIOR" origin "$COMMIT:refs/heads/datos" && exit 0
  sleep $((intento * 5))
done
exit 1
