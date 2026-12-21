#!/usr/bin/env bash
# Estado privado cifrado (sesión de WhatsApp, chats, documentos). Clave: STATE_KEY
set -e
cd "$(dirname "$0")/.."
F=state/estado.enc
if [ "$1" = "load" ]; then
  [ -f "$F" ] || { echo "sin estado"; exit 0; }
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:STATE_KEY -in "$F" | tar xz
  # docs.enc = documentos vigentes subidos desde la compu (pisan la copia vieja del estado)
  if [ -f state/docs.enc ]; then rm -rf docs; openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:STATE_KEY -in state/docs.enc | tar xz; echo "docs actualizados"; fi
  echo "estado cargado"
elif [ "$1" = "save" ]; then
  mkdir -p state auth data docs
  tar cz auth data docs | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:STATE_KEY -out "$F.tmp"
  mv "$F.tmp" "$F"
  git add "$F" >/dev/null 2>&1 || true
  if ! git diff --cached --quiet; then
    git -c user.name=ve-bot -c user.email=ve-bot@users.noreply.github.com commit -qm "estado" 
    # Si el push falla (alguien subió algo), traer lo nuevo sin trabarse por archivos editados a medias
    for i in 1 2 3 4 5; do
      git push -q && break
      git rebase --abort >/dev/null 2>&1 || true
      git pull -q --rebase --autostash -X theirs || { git rebase --abort >/dev/null 2>&1 || true; sleep 3; }
    done
  fi
fi
