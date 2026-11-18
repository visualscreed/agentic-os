// Prüffälle 0.4.3 (Entscheidung Tristan 17.11.2026: alle Repos privat): In der Deploy-Wache fragen normales `git push`, `git merge`
// und `gh pr merge` nicht mehr nach. Force-Push, Löschen auf GitHub, Deploy, Upload, Verschleierung und Unklares fragen weiter nach.
// Genutzt von tests/befehl-erkennung.test.mjs (Erkennung mit Option `frei`) und tests/wache.test.mjs (entscheide der Wache).

/** Stichwörter, die die Deploy-Wache freigibt (dieselbe Liste steht fest in werkzeuge/hooks/deploy-wache.cjs). */
export const FREI = ['git push', 'git merge', 'gh pr merge'];

/** Stichwort für Pushes, die auf GitHub etwas überschreiben oder löschen. */
export const FORCE = 'git push --force/--delete';

/** Mit `frei` nicht bewacht (Wache: keine Ausgabe). */
export const FREI_BEFEHLE = [
  // Pflichtfälle aus dem Auftrag
  'git push', 'git push -u origin feat/x', 'git push origin main', 'git push --tags', 'git push origin v1.2.3', 'git -C ~/projects/x push',
  'git merge feat/x', 'git merge --no-ff -m "x" feat/y', 'gh pr merge 12 --squash', 'git add -A && git commit -m x && git push',
  // weitere Alltagsformen
  'git push --set-upstream origin feat/x', 'git push origin HEAD', 'git push origin HEAD:refs/heads/feat/x', 'git push --follow-tags origin main',
  'git push origin main v0.3.0 2>&1 | tail -3', 'cd ~/projects/x && git push', 'git -C /home/nutzer/projects/x push origin main',
  'git push -o ci.skip origin main', 'git push --dry-run', 'git push -u origin feat/x --no-verify', 'git push origin :', 'git push --all origin',
  "git commit -m \"$(cat <<'EOF'\nText mit push und deploy\nEOF\n)\" && git push", 'git fetch && git merge --ff-only origin/main',
  'git merge --abort', 'git merge -s ort -X theirs feat/x', 'git merge --squash feat/x && git commit -m "x"', 'timeout 120 git push',
  'gh pr merge 12 --squash --auto', 'gh pr merge https://github.com/o/r/pull/12 --merge', 'gh pr merge feat/x --rebase --subject "Titel" --body "Text"',
  'gh pr merge -R o/r 12 -s', 'bash -c "git push origin main"', 'git -C "$DIR" push origin main',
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
];
