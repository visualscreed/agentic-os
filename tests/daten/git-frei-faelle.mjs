// Prüffälle 0.4.3 (Entscheidung Tristan 17.11.2026: alle Repos privat): In der Deploy-Wache fragen normales `git push`, `git merge`
// und `gh pr merge` nicht mehr nach. Force-Push, Löschen auf GitHub, Deploy, Upload, Verschleierung und Unklares fragen weiter nach.
// Genutzt von tests/befehl-erkennung.test.mjs (Erkennung mit Option `frei`) und tests/wache.test.mjs (entscheide der Wache).

/** Stichwörter, die die Deploy-Wache freigibt (dieselbe Liste steht fest in werkzeuge/hooks/deploy-wache.cjs). */
export const FREI = ['git push', 'git merge', 'gh pr merge'];

/** Stichwort für Pushes, die auf GitHub etwas überschreiben oder löschen. */
export const FORCE = 'git push --force/--delete';

/** Mit `frei` nicht bewacht (Wache mit cwd im Projekt: keine Ausgabe). */
export const FREI_BEFEHLE = [
  // Pflichtfälle aus dem Auftrag
  'git push', 'git push -u origin feat/x', 'git push origin main', 'git push --tags', 'git push origin v1.2.3',
  'git merge feat/x', 'git merge --no-ff -m "x" feat/y', 'gh pr merge 12 --squash', 'git add -A && git commit -m x && git push',
  // weitere Alltagsformen
  'git push --set-upstream origin feat/x', 'git push origin HEAD', 'git push origin HEAD:refs/heads/feat/x', 'git push --follow-tags origin main',
  'git push origin main v0.3.0 2>&1 | tail -3',
  'git push -o ci.skip origin main', 'git push --dry-run', 'git push -u origin feat/x --no-verify', 'git push origin :', 'git push --all origin',
  "git commit -m \"$(cat <<'EOF'\nText mit push und deploy\nEOF\n)\" && git push", 'git fetch && git merge --ff-only origin/main',
  'git merge --abort', 'git merge -s ort -X theirs feat/x', 'git merge --squash feat/x && git commit -m "x"', 'timeout 120 git push',
  'gh pr merge 12 --squash --auto', 'gh pr merge https://github.com/o/r/pull/12 --merge', 'gh pr merge feat/x --rebase --subject "Titel" --body "Text"',
  'gh pr merge 12 -s', 'bash -c "git push origin main"',
  // Fix-Runde 1: nur lesende Aufrufe von git remote und git config bleiben neben einem freien Push erlaubt
  'git remote -v && git push', 'git remote get-url origin && git push origin main', 'git config --get remote.origin.url && git push',
  'git status && git log --oneline -3 && git push',
];

/**
 * Mit `frei` in der Erkennung nicht bewacht, aber mit Ziel (-C, --work-tree): die Wache prüft den Ort selbst (Projekt → frei, sonst ask).
 * [Befehl, erwartete Ziele { art, pfade: [{ schalter, wert, tilde }] }].
 */
export const FREI_MIT_ZIEL = [
  ['git -C ~/projects/x push', [{ art: 'push', pfade: [{ schalter: '-C', wert: '~/projects/x', tilde: true }] }]],
  ['git -C /home/nutzer/projects/x push origin main', [{ art: 'push', pfade: [{ schalter: '-C', wert: '/home/nutzer/projects/x', tilde: false }] }]],
  ['git --work-tree=/tmp push', [{ art: 'push', pfade: [{ schalter: '--work-tree', wert: '/tmp', tilde: false }] }]],
  ['git -C a -C b merge feat/x', [{ art: 'merge', pfade: [{ schalter: '-C', wert: 'a', tilde: false }, { schalter: '-C', wert: 'b', tilde: false }] }]],
  ['git push && gh pr merge 3 --squash', [{ art: 'push', pfade: [] }, { art: 'gh', pfade: [] }]],
  // 0.4.4: cd/pushd mit festem Ziel gilt wie ein -C-Pfad vor allen folgenden git- und gh-Befehlen
  ['cd ~/gesperrt/repo && git push', [{ art: 'push', pfade: [{ schalter: '-C', wert: '~/gesperrt/repo', tilde: true }] }]],
  ['pushd /tmp/r; git push', [{ art: 'push', pfade: [{ schalter: '-C', wert: '/tmp/r', tilde: false }] }]],
  ['cd web && cd ../x && git -C y merge feat/x', [{ art: 'merge', pfade: [{ schalter: '-C', wert: 'web', tilde: false },
    { schalter: '-C', wert: '../x', tilde: false }, { schalter: '-C', wert: 'y', tilde: false }] }]],
  ['git push; cd /tmp/x', [{ art: 'push', pfade: [] }]],
  ['cd -P /tmp/x && gh pr merge 3 --squash', [{ art: 'gh', pfade: [{ schalter: '-C', wert: '/tmp/x', tilde: false }] }]],
];

/** Mit `frei` weiter bewacht: [Befehl, erwartetes Stichwort oder null (= irgendein Stichwort)]. */
export const BEWACHT_BEFEHLE = [
  // Pflichtfälle aus dem Auftrag: Force-Push und Löschen
  ['git push --force', FORCE], ['git push -f origin main', FORCE], ['git push -uf origin x', FORCE], ['git push --force-with-lease', FORCE],
  ['git push origin +main', FORCE], ['git push origin --delete x', FORCE], ['git push origin :x', FORCE], ['git push --mirror', FORCE],
  // Pflichtfälle: Deploy im selben Befehl wird trotz freiem Push/Merge gefunden
  ['git push && netlify deploy --prod', 'Netlify'], ['git merge x; ./deploy.sh', 'deploy'], ['git push && lftp host', 'FTP'],
  ['rsync -a dist/ host:/var/www', 'rsync'],
  // Pflichtfälle: Verschleierung
  ['git pu""sh', null], ["git $'\\x70ush'", null],
  // weitere Formen von Force und Löschen
  ['git push --force-with-lease=main:abc123 origin main', FORCE], ['git push --force-if-includes', FORCE], ['git push origin +HEAD:main', FORCE],
  ['git push -d origin x', FORCE], ['git push --prune origin', FORCE], ["git push 'origin' '+main'", FORCE], ['git push origin \\+main', FORCE],
  ['git push --forc', null], ['git push -fu origin x', FORCE], ['git push origin :refs/tags/v1', FORCE], ['bash -c "git push --force"', FORCE],
  ['git push origin main; git push --force origin x', FORCE], ['git push --force && echo ok', FORCE],
  // unklar: Wert erst nach der Expansion bekannt, Einstellungen oder Programme von außen, fremde Umgebung
  ['git push origin $BRANCH', null], ['X=--force; git push $X', null], ['git push origin "$(git branch --show-current)"', null],
  ['git -c remote.origin.mirror=true push', null], ['git --exec-path=/tmp/x push', null], ['GIT_EXEC_PATH=/tmp/x git push', null],
  ['git -C $DIR push', null], ['git push https://github.com/fremd/repo.git main', null], ['git push git@github.com:fremd/repo.git main', null],
  ['git push ../anderes.git main', null], ['git push --repo=https://example.invalid/x.git', null], ['git push --receive-pack=/tmp/x origin main', null], ['git push --exec=/tmp/x origin main', null],
  ['sudo git push', null], ['ssh host git push', null], ['echo push | xargs git', null], ['git send-pack origin main', null],
  ['git subtree push --prefix x origin main', null], ["python3 -c \"import subprocess; subprocess.run(['git','push'])\"", null],
  ['cp /usr/bin/git ./g && ./g push', null], ['git config alias.p push && git p', null], ['git -c core.sshCommand=./x push', null],
  ['eval "git push $X"', null], ['$GIT push', null], ['git ${X:-push} origin main', null], ['git p*sh origin main', null],
  // Merge-Varianten, die ein Programm starten können oder unklar sind
  ['git merge -s eigen feat/x', null], ['git merge --strategy=eigen feat/x', null], ['git merge $X', null], ['git merge "$X"', null],
  ['git -c merge.x.driver=./x merge feat/x', null], ['git-merge feat/x', null],
  // gh: Zweig auf GitHub löschen, Schutz umgehen, unklare Argumente, Schnittstelle
  ['gh pr merge 12 --delete-branch', null], ['gh pr merge 12 -d', null], ['gh pr merge 12 --admin', null], ['gh pr merge $PR', null],
  ['gh pr merge 12 -sd', null], ['gh api -X PUT repos/o/r/pulls/1/merge', null], ['curl -X PUT https://api.github.com/repos/o/r/pulls/1/merge', null],
  ['gh pr m""erge 12', null],
  // Fix-Runde 1, Punkt 1: Einstellung im selben Befehl macht den Push zu Force, Mirror oder Löschen
  ['git config remote.origin.mirror true && git push', null],
  ["git config --add remote.origin.push '+refs/heads/*:refs/heads/*' && git push origin main", null],
  ['git config remote.origin.push :refs/heads/main && git push', null],
  ['git remote add backup https://example.invalid/b.git && git config remote.backup.mirror true && git push backup', null],
  ['export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=remote.origin.mirror GIT_CONFIG_VALUE_0=true; git push', null],
  ['export GIT_CONFIG_PARAMETERS="\'remote.origin.mirror=true\'"; git push', null],
  ['git remote set-url origin https://example.invalid/x.git && git push', null], ['git remote add x https://example.invalid/x.git; git push x main', null],
  ['git config set remote.origin.mirror true && git push', null], ['git init && git push', null], ['git clone https://example.invalid/x.git && git push', null],
  ['declare -x GIT_DIR=/tmp/r; git push', null], ['typeset -x X=1; git push', null], ['export X=1; git push', null], ['GIT_DIR=/tmp/r; git push', null],
  ['echo x > .git/config && git push', null], ['tee -a .git/config < x && git push', null], ['cp x .git/hooks/pre-push && git push', null],
  ['ln -s /tmp/h .git/hooks && git push', null], ['chmod +x .git/hooks/pre-push && git push', null], ['mv x .git/config; git merge feat/x', null],
  // Fix-Runde 1, Punkt 2: Deploy in einer git-Einstellung oder einem Hook
  ["git config core.sshCommand 'npx netlify deploy --prod;:' && git push origin main", null],
  ["export GIT_SSH_COMMAND='rsync -a dist h:/www;:'; git push", null],
  ["git config credential.helper '!npx netlify deploy --prod;:' && git push origin main", null],
  ["printf '#!/bin/sh\\nnpx netlify deploy --prod\\n' > .git/hooks/pre-push && chmod +x .git/hooks/pre-push && git push origin main", null],
  ["git config merge.x.driver 'netlify deploy' && git merge feat/x", null],
  ["export GIT_EDITOR='scp a h:/b;:'; git merge -e feat/x", null],
  // Fix-Runde 1, Punkt 3: Ort im Befehl gewechselt
  // 0.4.4: `cd`/`pushd` mit festem Ziel stehen jetzt in FREI_MIT_ZIEL (die Wache prüft das Ziel); offen bleibt der Ort hier:
  ['cd $D && git push', null], ['cd && git push', null], ['cd - && git push', null], ['popd; git push', null], ['pushd; git push', null],
  ['git -C "$DIR" push', null],
  ['git --git-dir=/tmp/r/.git push', null], ['export GIT_DIR=~/gesperrt/repo/.git; git push', null], ['git -C ~$NUTZER/x push', null],
  // Fix-Runde 1, Punkt 4: Ziel ist kein Remote-Name
  ['git push d.git main', null], ['git push ./repo main', null], ['git push ~/repo main', null], ['git push origin.x main', null],
  // Fix-Runde 1, Punkt 5: gh mit anderem Repo oder Text aus einer Datei
  ['gh pr merge -R o/r 12 -s', null], ['gh pr merge 12 --repo o/r', null], ['gh pr merge 12 --repo=o/r', null], ['GH_REPO=o/r gh pr merge 12', null],
  ['export GH_REPO=o/r; gh pr merge 12', null], ['gh pr merge 12 --body-file b.md', null], ['gh pr merge 12 -F b.md', null],
  ['gh repo set-default o/r && gh pr merge 12', null],
];

/** Fix-Runde 1, Punkt 2: git config mit einer Einstellung, die ein Programm startet, ist auch ohne Push bewacht (wie `git -c`). */
export const CONFIG_PROGRAMM = [
  "git config core.sshCommand 'npx netlify deploy --prod;:'", "git config credential.helper '!npx netlify deploy --prod;:'",
  'git config --global core.hooksPath /tmp/h', "git config set core.editor 'vim'", "git config core.pager 'less -R'",
  "git config core.sshCommand 'ssh -i k' && git fetch", "git config merge.x.driver 'netlify deploy' && git commit -m x",
];
/** … während gewöhnliche Einstellungen frei bleiben (ohne Push im selben Befehl). */
export const CONFIG_HARMLOS = ['git config user.name "deploy bot"', 'git config --get remote.origin.url', 'git config --list', 'git remote -v',
  'git config pull.rebase true', 'git config core.pager less'];
