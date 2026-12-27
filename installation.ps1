<#
.SYNOPSIS
  Installation unique et guidée de ton équipe d'agents, en 6 étapes.
.DESCRIPTION
  À lancer sur le PC Windows où la commande « gh » est connectée à ton compte GitHub.
  Tu peux arrêter à tout moment : le script reprend à la première étape non terminée.
  Les jetons passent du presse-papiers aux secrets GitHub, sans jamais s'afficher.
.EXAMPLE
  .\installation.ps1
  Commence l'installation, ou la reprend.
.EXAMPLE
  .\installation.ps1 -Etat
  Montre ce qui est fait, sans rien changer.
.EXAMPLE
  .\installation.ps1 -Etape 3
  Refait une étape. L'étape 3 sert aussi à remplacer un jeton expiré.
#>
[CmdletBinding()]
param(
  [switch]$Etat,
  [ValidateRange(0, 6)][int]$Etape = 0
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # Web requests are much slower with a progress bar on PowerShell 5.1.

$Owner = 'shoyencode'
$Repo = "$Owner/projects-management"
$SecretEnvironment = 'usine' # Its secrets can only be read by workflows of the main branch.
$GitHubApi = 'https://api.github.com'
$CloudflareApi = 'https://api.cloudflare.com/client/v4'

# ---------- Dialogue ----------

function Write-Line([string]$Text) { Write-Host "  $Text" }
function Write-Success([string]$Text) { Write-Host "  OK : $Text" -ForegroundColor Green }
function Write-Problem([string]$Text) { Write-Host "  $Text" -ForegroundColor Yellow }

function Wait-Enter([string]$Prompt = "Entrée quand c'est fait") {
  $answer = "$(Read-Host "  > $Prompt (q pour arrêter)")".Trim()
  if ($answer -eq 'q') { throw [System.OperationCanceledException]::new() }
  return $answer
}

# Tokens come from the clipboard: typed or pasted, a line break would cut them and they would show on screen.
function Read-Token([string]$Pattern) {
  while ($true) {
    $null = Wait-Enter 'Copie le jeton, reviens ici, puis Entrée'
    $token = "$(Get-Clipboard -Raw)" -replace '\s', ''
    if ($token -match $Pattern) {
      Set-Clipboard -Value ' '
      return $token
    }
    Write-Problem 'Le presse-papiers ne contient pas ce jeton en entier. Copie-le à nouveau.'
  }
}

# ---------- GitHub et API ----------

function Invoke-Gh {
  $ErrorActionPreference = 'Continue' # On PowerShell 5.1, any text on stderr would stop the script.
  $output = & gh @args 2>&1 | ForEach-Object { "$_" }
  if ($LASTEXITCODE -ne 0) { throw "GitHub a répondu : $($output -join ' ')" }
  return $output
}

function Get-RepoVariable([string]$Name) {
  $variables = Invoke-Gh variable list --repo $Repo --json 'name,value' | ConvertFrom-Json
  return ($variables | Where-Object { $_.name -eq $Name }).value
}

function Set-RepoVariable([string]$Name, [string]$Value) {
  $null = Invoke-Gh variable set $Name --repo $Repo --body $Value
}

function Set-RepoSecret([string]$Name, [string]$Value) {
  $ErrorActionPreference = 'Continue'
  $OutputEncoding = [System.Text.ASCIIEncoding]::new() # No byte order mark in front of the value.
  $output = $Value | & gh secret set $Name --repo $Repo --env $SecretEnvironment 2>&1 | ForEach-Object { "$_" }
  if ($LASTEXITCODE -ne 0) { throw "GitHub n'a pas enregistré $Name : $($output -join ' ')" }
}

# Calls an API with a token that gh does not know, and returns the HTTP status instead of throwing.
function Invoke-Api([string]$Uri, [string]$Token, [string]$Method = 'Get') {
  $headers = @{ Authorization = "Bearer $Token"; Accept = 'application/json'; 'User-Agent' = 'installation' }
  try {
    $response = Invoke-WebRequest -Uri $Uri -Method $Method -Headers $headers -UseBasicParsing -TimeoutSec 30
    $body = if ($response.Content) { $response.Content | ConvertFrom-Json }
    return [pscustomobject]@{ Status = [int]$response.StatusCode; Body = $body; Headers = $response.Headers }
  } catch {
    $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
    if ($status -eq 0) { throw "Pas de réponse de $(([uri]$Uri).Host). Vérifie ta connexion." }
    return [pscustomobject]@{ Status = $status; Body = $null; Headers = @{} }
  }
}

function Save-ExpirationDate([string]$TokenName, $Response) {
  $expiration = "$($Response.Headers['GitHub-Authentication-Token-Expiration'])"
  if ($expiration -match '^\d{4}-\d{2}-\d{2}') { Set-RepoVariable "${TokenName}_EXPIRE" $Matches[0] }
}

# ---------- Étape 1 ----------

function Install-AgentsAccount {
  # The agents join this repository at the end of this step: main must already be protected.
  $rules = Invoke-Gh api "repos/$Repo/rules/branches/main" --jq '.[].type'
  if ($rules -notcontains 'pull_request') { throw "La branche main n'est pas protégée. Dis-le-moi dans la conversation Claude Code." }

  Write-Line "Les agents auront leur propre compte GitHub : ils ne pourront ni approuver ni fusionner à ta place."
  Write-Line "GitHub ne permet pas de le créer depuis ton compte : c'est une inscription normale, faite à part."
  Write-Line 'Ouvre une fenêtre de navigation privée et garde-la pendant toute cette étape.'
  Write-Host ''
  Set-Clipboard -Value 'https://github.com/signup'
  Write-Line "1. L'adresse d'inscription est copiée : colle-la dans la fenêtre privée et crée le compte."
  Write-Line '   Donne-lui un autre mot de passe, et une autre adresse dans une vraie messagerie, comme Proton Mail.'
  Write-Line "   Pas d'adresse jetable ni de service d'alias : GitHub peut bloquer le compte sans prévenir."
  $null = Wait-Enter
  Set-Clipboard -Value 'https://github.com/settings/security'
  Write-Line '2. Adresse suivante copiée : active la double authentification et garde les codes de secours.'
  $null = Wait-Enter
  Set-Clipboard -Value 'https://github.com/settings/tokens/new?scopes=repo:invite&description=Invitations'
  Write-Line '3. Adresse suivante copiée : crée le jeton qui accepte les invitations, sans donner accès au code.'
  Write-Line '   Seul « repo:invite » est coché. Pour « Expiration », choisis « No expiration ».'

  while ($true) {
    $token = Read-Token '^ghp_\w{30,}$'
    $user = Invoke-Api "$GitHubApi/user" $token
    $scopes = "$($user.Headers['X-OAuth-Scopes'])"
    if ($user.Status -ne 200) { Write-Problem "GitHub refuse ce jeton (réponse $($user.Status)). Crée-en un autre." }
    elseif ($user.Body.login -eq $Owner) { Write-Problem 'Ce jeton vient de ton propre compte. Crée-le dans la fenêtre privée.' }
    elseif ($scopes -ne 'repo:invite') { Write-Problem "Ce jeton doit avoir seulement le droit « repo:invite », et il a : $scopes. Crée-en un autre." }
    else { break }
  }
  $login = $user.Body.login

  # GitHub can hide a new account from everyone else without telling its owner: its work would stay invisible.
  try { $null = Invoke-Gh api "users/$login" --jq .login }
  catch {
    Write-Problem $_.Exception.Message
    throw "Ton compte ne voit pas le compte $login. GitHub l'a peut-être bloqué : demande une vérification sur https://support.github.com/contact"
  }

  # GitHub returns an invitation, or nothing when the account already has access.
  $invitation = Invoke-Gh api --method PUT "repos/$Repo/collaborators/$login" --jq .id
  if ($invitation) {
    $answer = Invoke-Api "$GitHubApi/user/repository_invitations/$invitation" $token 'Patch'
    if ($answer.Status -ne 204) { throw "Le compte $login n'a pas pu accepter l'invitation (réponse $($answer.Status))." }
  }
  Set-RepoSecret 'JETON_AGENTS' $token
  Save-ExpirationDate 'JETON_AGENTS' $user
  Set-RepoVariable 'COMPTE_AGENTS' $login
  Write-Success "le compte $login a rejoint le repo."
}

# ---------- Étape 2 ----------

function Connect-ClaudeToGitHub {
  $login = Get-RepoVariable 'COMPTE_AGENTS'
  if (-not $login) { throw "Fais d'abord l'étape 1." }

  Write-Line 'Utilise maintenant ton navigateur habituel, pas la fenêtre privée.'
  Write-Host ''
  Start-Process 'https://github.com/apps/claude/installations/new'
  Write-Line "1. Avec ton compte $Owner, installe l'application Claude et choisis « All repositories »."
  Write-Line "   Si elle est déjà installée, vérifie seulement ce choix."
  $null = Wait-Enter
  Start-Process 'https://github.com'
  Write-Line "2. Dans GitHub, clique sur ta photo, puis sur « Add account », et connecte-toi avec $login."
  $null = Wait-Enter
  Start-Process 'https://claude.ai/customize/connectors'
  Write-Line "3. Dans Claude, trouve GitHub dans la liste. Avec « Plus d'actions », déconnecte-le, puis reconnecte-le."
  Write-Line "   Quand GitHub demande quel compte utiliser, choisis $login."
  Write-Line '   Désormais, tes sessions cloud ne voient que les repos privés où ce compte est invité.'
  $null = Wait-Enter
  Write-Line "4. Dans GitHub, clique sur ta photo, puis sur « Switch account », et reviens sur $Owner."
  $null = Wait-Enter
}

# ---------- Étape 3 ----------

function Save-FactoryToken {
  $rights = 'administration', 'contents', 'workflows', 'actions', 'actions_variables', 'secrets', 'environments', 'issues', 'pull_requests' |
    ForEach-Object { "$_=write" }
  Start-Process ('https://github.com/settings/personal-access-tokens/new?name=Usine&description=Cree+et+configure+les+repos&expires_in=366&' +
    ($rights -join '&') + '&vulnerability_alerts=read&plan=read')
  Write-Line "Si GitHub demande quel compte utiliser, choisis $Owner. La page est déjà remplie :"
  Write-Line "choisis seulement « All repositories », puis crée le jeton."
  Write-Line "C'est le jeton le plus sensible : il sert à créer et configurer tes repos."

  $privateRepos = 'user/repos?affiliation=owner&visibility=private&per_page=100'
  $expected = [int](Invoke-Gh api $privateRepos --jq length)
  while ($true) {
    $token = Read-Token '^github_pat_\w{50,}$'
    $user = Invoke-Api "$GitHubApi/user" $token
    if ($user.Status -ne 200) { Write-Problem "GitHub refuse ce jeton (réponse $($user.Status)). Crée-en un autre."; continue }
    if ($user.Body.login -ne $Owner) { Write-Problem "Ce jeton vient du compte $($user.Body.login). Reviens sur $Owner, puis crée-en un autre."; continue }
    if (@((Invoke-Api "$GitHubApi/$privateRepos" $token).Body).Count -lt $expected) {
      Write-Problem 'Ce jeton ne voit pas tous tes repos privés. Modifie-le et choisis « All repositories », puis copie-le à nouveau.'
      continue
    }
    $missing = @{
      Administration = "repos/$Repo/actions/permissions"
      Secrets        = "repos/$Repo/actions/secrets"
      Variables      = "repos/$Repo/actions/variables"
      Plan           = "users/$Owner/settings/billing/usage"
    }.GetEnumerator() | Where-Object { (Invoke-Api "$GitHubApi/$($_.Value)" $token).Status -ne 200 } | ForEach-Object { $_.Key }
    if (-not $missing) { break }
    Write-Problem "Il manque des droits à ce jeton : $($missing -join ', '). Crée-en un autre depuis la page déjà remplie."
  }
  Set-RepoSecret 'JETON_USINE' $token
  Save-ExpirationDate 'JETON_USINE' $user
}

function Save-ClaudeToken {
  if (-not (Get-Command claude -ErrorAction SilentlyContinue)) { throw "La commande « claude » est introuvable. Dis-le-moi dans la conversation Claude Code." }
  Write-Line 'Une page de Claude va s''ouvrir : autorise, puis copie le jeton affiché ici, qui commence par « sk-ant-oat ».'
  Write-Line "Il sert aux relectures automatiques, sur le quota de ton plan. Il est valable un an."
  $null = Wait-Enter 'Entrée pour ouvrir la page'
  & claude setup-token
  while ($true) {
    $token = Read-Token '^sk-ant-oat\d\d-[\w-]{60,}$'
    Write-Line 'Essai du jeton, environ 10 secondes…'
    $ErrorActionPreference = 'Continue'
    $env:CLAUDE_CODE_OAUTH_TOKEN = $token
    try { $reply = '' | & claude -p 'Reply with OK only.' --model haiku 2>&1 | ForEach-Object { "$_" } }
    finally { Remove-Item Env:\CLAUDE_CODE_OAUTH_TOKEN }
    $ErrorActionPreference = 'Stop'
    if ($LASTEXITCODE -eq 0) { break }
    Write-Problem "Claude a répondu : $($reply -join ' ')"
    if ("$reply" -notmatch '401|authenticat|token') { # A used-up quota, for example, says nothing about the token.
      if ((Wait-Enter "Entrée pour copier à nouveau le jeton, g pour garder celui-ci") -eq 'g') { break }
    }
  }
  Set-RepoSecret 'CLAUDE_CODE_OAUTH_TOKEN' $token
  Set-RepoVariable 'CLAUDE_CODE_OAUTH_TOKEN_EXPIRE' (Get-Date).AddDays(364).ToString('yyyy-MM-dd')
}

function Save-CloudflareToken {
  $rights = '[{"key":"page","type":"edit"},{"key":"d1","type":"edit"},{"key":"workers_scripts","type":"edit"},{"key":"account_settings","type":"read"}]'
  Start-Process ("https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=$([uri]::EscapeDataString($rights))&accountId=*&zoneId=all&name=Usine")
  Write-Line "La page est déjà remplie : continue jusqu'au résumé, puis crée le jeton."
  Write-Line 'Il sert à mettre en ligne les applications et leurs bases de données.'
  while ($true) {
    $token = Read-Token '^[\w-]{40,}$'
    $check = Invoke-Api "$CloudflareApi/user/tokens/verify" $token
    if ($check.Status -ne 200 -or $check.Body.result.status -ne 'active') { Write-Problem "Cloudflare refuse ce jeton (réponse $($check.Status)). Crée-en un autre."; continue }
    $accounts = @((Invoke-Api "$CloudflareApi/accounts" $token).Body.result | Where-Object { $_ })
    if ($accounts.Count -eq 0) { Write-Problem "Ce jeton ne voit aucun compte Cloudflare. Crée-en un autre depuis la page déjà remplie."; continue }
    $account = $accounts[0]
    if ($accounts.Count -gt 1) {
      for ($i = 0; $i -lt $accounts.Count; $i++) { Write-Line "$($i + 1). $($accounts[$i].name)" }
      do { $choice = (Wait-Enter 'Numéro du compte Cloudflare à utiliser') -as [int] } until ($choice -ge 1 -and $choice -le $accounts.Count)
      $account = $accounts[$choice - 1]
    }
    $missing = 'pages/projects', 'd1/database', 'workers/scripts' |
      Where-Object { (Invoke-Api "$CloudflareApi/accounts/$($account.id)/$_" $token).Status -ne 200 }
    if (-not $missing) { break }
    Write-Problem "Il manque des droits à ce jeton : $($missing -join ', '). Crée-en un autre depuis la page déjà remplie."
  }
  Set-RepoSecret 'CLOUDFLARE_API_TOKEN' $token
  Set-RepoVariable 'CLOUDFLARE_ACCOUNT_ID' $account.id
}

function Save-Tokens {
  $tokens = [ordered]@{
    JETON_USINE             = @("de l'usine", { Save-FactoryToken })
    CLAUDE_CODE_OAUTH_TOKEN = @('de Claude', { Save-ClaudeToken })
    CLOUDFLARE_API_TOKEN    = @('de Cloudflare', { Save-CloudflareToken })
  }
  $saved = @(Invoke-Gh secret list --repo $Repo --env $SecretEnvironment --json name --jq '.[].name')
  foreach ($name in $tokens.Keys) {
    $label, $save = $tokens[$name]
    Write-Host "`n  Jeton $label"
    if ($saved -contains $name -and (Wait-Enter 'Déjà enregistré. Entrée pour le garder, r pour le remplacer') -ne 'r') { continue }
    & $save
    Write-Success "jeton $label enregistré."
  }
}

# ---------- Étapes 4 à 6 ----------

function Confirm-Budget {
  Start-Process 'https://github.com/settings/billing'
  Write-Line 'Clique sur « Budgets and alerts ».'
  Write-Line 'Le budget « Actions » doit être à 0 $, avec « Stop usage when budget limit is reached » coché.'
  Write-Line "S'il n'existe pas, crée-le avec « New budget ». Ainsi, GitHub ne pourra rien te facturer."
  $null = Wait-Enter
}

function Get-SetupMessage([string]$File) {
  return [System.IO.File]::ReadAllText((Join-Path $PSScriptRoot "projet/$File"))
}

function New-ClaudeProjects {
  $projects = [ordered]@{
    'Amélioration' = 'amelioration.md'
    'Réserve 1'    = 'reserve.md'
    'Réserve 2'    = 'reserve.md'
    'Réserve 3'    = 'reserve.md'
  }
  Start-Process 'https://claude.ai/code/projects/browse'
  Write-Line 'Crée 4 Projets vides. Pour chacun, je copie le nom, puis le message à envoyer.'
  foreach ($name in $projects.Keys) {
    Write-Host ''
    Set-Clipboard -Value $name
    Write-Line "« $name » : crée un nouveau Projet et colle son nom. Ne remplis rien d'autre."
    $null = Wait-Enter 'Entrée quand sa conversation est ouverte'
    Set-Clipboard -Value (Get-SetupMessage $projects[$name])
    Write-Line 'Le message est copié : colle-le dans cette conversation et envoie-le.'
    $null = Wait-Enter "Entrée quand c'est envoyé"
  }
  Write-Host ''
  Write-Line 'Attends que les 4 Projets aient répondu « Prêt ».'
  $null = Wait-Enter "Entrée quand c'est le cas"
  Set-Clipboard -Value (Get-SetupMessage 'principal.md')
  Write-Line "Dernier message copié : ouvre ton Projet « Projects Management », colle-le et envoie-le."
  Write-Line "Il va écrire aux 4 autres. Réponds « Toujours autoriser » à chaque demande."
  $null = Wait-Enter
}

function Disable-Connectors {
  Write-Line 'Sans ce réglage, tous les agents reçoivent tes connecteurs (Gmail, Drive, Agenda, Shopify…), même en écriture.'
  Write-Line 'Dans « Projects Management », ouvre le fil « Connecteurs ».'
  Write-Line 'Clique sur le « + » à côté de la zone de message, puis sur « Connecteurs », et désactive-les tous.'
  Write-Line 'Tes nouvelles discussions Claude démarreront aussi sans eux. Tu les réactives au même endroit, au cas par cas.'
  $null = Wait-Enter
}

# ---------- Déroulement ----------

$Steps = @(
  @{ Title = 'Le compte GitHub des agents'; Run = { Install-AgentsAccount } }
  @{ Title = 'Relier Claude à ce compte'; Run = { Connect-ClaudeToGitHub } }
  @{ Title = 'Les trois autres jetons'; Run = { Save-Tokens } }
  @{ Title = 'Le budget GitHub'; Run = { Confirm-Budget } }
  @{ Title = 'Les Projets Claude'; Run = { New-ClaudeProjects } }
  @{ Title = 'Les connecteurs'; Run = { Disable-Connectors } }
)

# Progress lives in a repository variable, so that Claude can read it too.
function Get-DoneSteps {
  return @("$(Get-RepoVariable 'INSTALLATION')" -split ',' | Where-Object { $_ } | ForEach-Object { [int]$_ })
}

function Start-Installation {
  if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { throw 'La commande « gh » est introuvable.' }
  $login = Invoke-Gh api user --jq .login
  if ($login -ne $Owner) { throw "« gh » est connecté au compte $login au lieu de $Owner. Lance : gh auth switch" }

  $done = Get-DoneSteps
  if ($Etat) {
    for ($i = 1; $i -le $Steps.Count; $i++) {
      Write-Line "$i. $($Steps[$i - 1].Title) : $(if ($done -contains $i) { 'fait' } else { 'à faire' })"
    }
    return
  }

  $todo = if ($Etape) { @($Etape) } else { @(1..$Steps.Count | Where-Object { $done -notcontains $_ }) }
  foreach ($number in $todo) {
    Write-Host "`nÉtape $number sur $($Steps.Count) : $($Steps[$number - 1].Title)`n" -ForegroundColor Cyan
    & $Steps[$number - 1].Run
    $done = @(@($done) + $number | Sort-Object -Unique)
    Set-RepoVariable 'INSTALLATION' ($done -join ',')
  }
  if ($done.Count -eq $Steps.Count) {
    Write-Host "`nInstallation terminée." -ForegroundColor Green
    Write-Line 'Écris « installation faite » dans la conversation Claude Code : on testera les liaisons ensemble.'
  }
}

if ($MyInvocation.InvocationName -ne '.') {
  try { Start-Installation }
  catch [System.OperationCanceledException] { Write-Host "`nArrêté. Relance .\installation.ps1 pour reprendre à cette étape." }
  catch {
    Write-Host "`nProblème : $($_.Exception.Message)" -ForegroundColor Red
    Write-Host 'Relance .\installation.ps1 pour reprendre à cette étape.'
    exit 1
  }
}
