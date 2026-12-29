<#
.SYNOPSIS
  One-time guided setup of your team of agents, in 6 steps.
.DESCRIPTION
  Run it on the Windows computer where the "gh" command is signed in to your GitHub account.
  You can stop at any time: the script starts again at the first unfinished step.
  Tokens go from the clipboard to the GitHub secrets, without ever being shown.
.EXAMPLE
  .\setup.ps1
  Starts the setup, or picks it up where it stopped.
.EXAMPLE
  .\setup.ps1 -Status
  Shows what is done, without changing anything.
.EXAMPLE
  .\setup.ps1 -Step 3
  Runs one step again. Step 3 is also how you replace an expired token.
#>
[CmdletBinding()]
param(
  [switch]$Status,
  [ValidateRange(0, 6)][int]$Step = 0
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # Web requests are much slower with a progress bar on PowerShell 5.1.

$Owner = 'shoyencode'
$Repo = "$Owner/projects-management"
$SecretEnvironment = 'factory' # Its secrets can only be read by workflows of the main branch.
$GitHubApi = 'https://api.github.com'
$CloudflareApi = 'https://api.cloudflare.com/client/v4'

# ---------- Dialogue ----------

function Write-Line([string]$Text) { Write-Host "  $Text" }
function Write-Success([string]$Text) { Write-Host "  OK: $Text" -ForegroundColor Green }
function Write-Problem([string]$Text) { Write-Host "  $Text" -ForegroundColor Yellow }

function Wait-Enter([string]$Prompt = 'Enter when it is done') {
  $answer = "$(Read-Host "  > $Prompt (q to stop)")".Trim()
  if ($answer -eq 'q') { throw [System.OperationCanceledException]::new() }
  return $answer
}

# Tokens come from the clipboard: typed or pasted, a line break would cut them and they would show on screen.
function Read-Token([string]$Pattern) {
  while ($true) {
    $null = Wait-Enter 'Copy the token, come back here, then Enter'
    $token = "$(Get-Clipboard -Raw)" -replace '\s', ''
    if ($token -match $Pattern) {
      Set-Clipboard -Value ' '
      return $token
    }
    Write-Problem 'The clipboard does not hold this whole token. Copy it again.'
  }
}

# ---------- GitHub and APIs ----------

function Invoke-Gh {
  $ErrorActionPreference = 'Continue' # On PowerShell 5.1, any text on stderr would stop the script.
  $output = & gh @args 2>&1 | ForEach-Object { "$_" }
  if ($LASTEXITCODE -ne 0) { throw "GitHub answered: $($output -join ' ')" }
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
  if ($LASTEXITCODE -ne 0) { throw "GitHub did not save ${Name}: $($output -join ' ')" }
}

# Calls an API with a token that gh does not know, and returns the HTTP status instead of throwing.
function Invoke-Api([string]$Uri, [string]$Token, [string]$Method = 'Get', $Json) {
  $headers = @{ Authorization = "Bearer $Token"; Accept = 'application/json'; 'User-Agent' = 'setup' }
  $content = if ($Json) { @{ Body = $Json; ContentType = 'application/json' } } else { @{} }
  try {
    $response = Invoke-WebRequest -Uri $Uri -Method $Method -Headers $headers -UseBasicParsing -TimeoutSec 30 @content
    $body = if ($response.Content) { $response.Content | ConvertFrom-Json }
    return [pscustomobject]@{ Status = [int]$response.StatusCode; Body = $body; Headers = $response.Headers }
  } catch {
    $code = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
    if ($code -eq 0) { throw "No answer from $(([uri]$Uri).Host). Check your connection." }
    return [pscustomobject]@{ Status = $code; Body = $null; Headers = @{} }
  }
}

function Save-ExpirationDate([string]$TokenName, $Response) {
  $expiration = "$($Response.Headers['GitHub-Authentication-Token-Expiration'])"
  if ($expiration -match '^\d{4}-\d{2}-\d{2}') { Set-RepoVariable "${TokenName}_EXPIRES" $Matches[0] }
}

# ---------- Step 1 ----------

function Install-AgentsAccount {
  # The agents join this repository at the end of this step: main must already be protected.
  $rules = Invoke-Gh api "repos/$Repo/rules/branches/main" --jq '.[].type'
  if ($rules -notcontains 'pull_request') { throw 'The main branch is not protected. Tell Claude Code about it.' }

  Write-Line 'The agents get their own GitHub account, so they can neither approve nor merge in your place.'
  Write-Line 'GitHub does not let you create it from your account: it is a normal sign-up, done separately.'
  Write-Line 'Open a private browsing window and keep it during this whole step.'
  Write-Host ''
  Set-Clipboard -Value 'https://github.com/signup'
  Write-Line '1. The sign-up address is copied: paste it in the private window and create the account.'
  Write-Line '   Give it another password, and another address in a real mailbox, such as Proton Mail.'
  Write-Line '   No disposable address and no alias service: GitHub may block the account without telling you.'
  $null = Wait-Enter
  Set-Clipboard -Value 'https://github.com/settings/security'
  Write-Line '2. Next address copied: turn on two-factor authentication and keep the recovery codes.'
  $null = Wait-Enter
  Set-Clipboard -Value 'https://github.com/settings/tokens/new?scopes=repo:invite&description=Invitations'
  Write-Line '3. Next address copied: create the token that accepts invitations, without access to the code.'
  Write-Line '   Only "repo:invite" is checked. For "Expiration", choose "No expiration".'

  while ($true) {
    $token = Read-Token '^ghp_\w{30,}$'
    $user = Invoke-Api "$GitHubApi/user" $token
    $scopes = "$($user.Headers['X-OAuth-Scopes'])"
    if ($user.Status -ne 200) { Write-Problem "GitHub refuses this token (answer $($user.Status)). Create another one." }
    elseif ($user.Body.login -eq $Owner) { Write-Problem 'This token comes from your own account. Create it in the private window.' }
    elseif ($scopes -ne 'repo:invite') { Write-Problem "This token must only have the right `"repo:invite`", and it has: $scopes. Create another one." }
    else { break }
  }
  $login = $user.Body.login

  # GitHub can hide a new account from everyone else without telling its owner: its work would stay invisible.
  try { $null = Invoke-Gh api "users/$login" --jq .login }
  catch {
    Write-Problem $_.Exception.Message
    throw "Your account cannot see the account $login. GitHub may have blocked it: ask for a review on https://support.github.com/contact"
  }

  # GitHub returns an invitation, or nothing when the account already has access.
  $invitation = Invoke-Gh api --method PUT "repos/$Repo/collaborators/$login" --jq .id
  if ($invitation) {
    $answer = Invoke-Api "$GitHubApi/user/repository_invitations/$invitation" $token 'Patch'
    if ($answer.Status -ne 204) { throw "The account $login could not accept the invitation (answer $($answer.Status))." }
  }
  Set-RepoSecret 'AGENTS_TOKEN' $token
  Save-ExpirationDate 'AGENTS_TOKEN' $user
  Set-RepoVariable 'AGENTS_ACCOUNT' $login
  Write-Success "the account $login joined the repository."
}

# ---------- Step 2 ----------

function Connect-ClaudeToGitHub {
  $login = Get-RepoVariable 'AGENTS_ACCOUNT'
  if (-not $login) { throw 'Do step 1 first.' }

  Write-Line 'Now use your usual browser, not the private window.'
  Write-Host ''
  Start-Process 'https://github.com/apps/claude/installations/new'
  Write-Line "1. With your account $Owner, install the Claude app and choose `"All repositories`"."
  Write-Line '   If it is already installed, only check this choice.'
  $null = Wait-Enter
  Start-Process 'https://github.com'
  Write-Line "2. In GitHub, click your picture, then `"Add account`", and sign in with $login."
  $null = Wait-Enter
  Start-Process 'https://claude.ai/customize/connectors'
  Write-Line '3. In Claude, find GitHub in the list. With "More actions", disconnect it, then connect it again.'
  Write-Line "   When GitHub asks which account to use, choose $login."
  Write-Line '   From now on, your cloud sessions only see the private repositories where this account is invited.'
  $null = Wait-Enter
  Write-Line "4. In GitHub, click your picture, then `"Switch account`", and go back to $Owner."
  $null = Wait-Enter
}

# ---------- Step 3 ----------

function Save-FactoryToken {
  $rights = 'administration', 'contents', 'workflows', 'actions', 'actions_variables', 'secrets', 'environments', 'issues', 'pull_requests' |
    ForEach-Object { "$_=write" }
  Start-Process ('https://github.com/settings/personal-access-tokens/new?name=Factory&description=Creates+and+sets+up+the+repositories&expires_in=366&' +
    ($rights -join '&') + '&vulnerability_alerts=read&plan=read')
  Write-Line "If GitHub asks which account to use, choose $Owner. The page is already filled in:"
  Write-Line 'only choose "All repositories", then create the token.'
  Write-Line 'It is the most sensitive token: it creates and sets up your repositories.'

  $privateRepos = 'user/repos?affiliation=owner&visibility=private&per_page=100'
  $expected = [int](Invoke-Gh api $privateRepos --jq length)
  while ($true) {
    $token = Read-Token '^github_pat_\w{50,}$'
    $user = Invoke-Api "$GitHubApi/user" $token
    if ($user.Status -ne 200) { Write-Problem "GitHub refuses this token (answer $($user.Status)). Create another one."; continue }
    if ($user.Body.login -ne $Owner) { Write-Problem "This token comes from the account $($user.Body.login). Go back to $Owner, then create another one."; continue }
    if (@((Invoke-Api "$GitHubApi/$privateRepos" $token).Body).Count -lt $expected) {
      Write-Problem 'This token does not see all your private repositories. Edit it and choose "All repositories", then copy it again.'
      continue
    }
    $missing = @{
      Administration = "repos/$Repo/actions/permissions"
      Secrets        = "repos/$Repo/actions/secrets"
      Variables      = "repos/$Repo/actions/variables"
      Plan           = "users/$Owner/settings/billing/usage"
    }.GetEnumerator() | Where-Object { (Invoke-Api "$GitHubApi/$($_.Value)" $token).Status -ne 200 } | ForEach-Object { $_.Key }
    if (-not $missing) { break }
    Write-Problem "This token lacks some rights: $($missing -join ', '). Create another one from the page that is already filled in."
  }
  Set-RepoSecret 'FACTORY_TOKEN' $token
  Save-ExpirationDate 'FACTORY_TOKEN' $user
}

# The clicks of the chat use this one, so that they never touch the factory token.
function Save-ApprovalToken {
  Start-Process ('https://github.com/settings/personal-access-tokens/new?name=Approval&description=Sends+the+approvals+clicked+in+the+chat&expires_in=366' +
    '&pull_requests=write&contents=read&issues=read')
  Write-Line "If GitHub asks which account to use, choose $Owner. The page is already filled in:"
  Write-Line 'only choose "All repositories", then create the token.'
  while ($true) {
    $token = Read-Token '^github_pat_\w{50,}$'
    $user = Invoke-Api "$GitHubApi/user" $token
    if ($user.Status -ne 200 -or $user.Body.login -ne $Owner) { Write-Problem "This token does not come from the account $Owner. Create another one."; continue }
    if ((Invoke-Api "$GitHubApi/repos/$Repo/pulls" $token).Status -ne 200) { Write-Problem 'This token does not see the pull requests. Create another one from the page that is already filled in.'; continue }
    # A branch on a commit that does not exist creates nothing: GitHub answers 422 to a token that may write code, 403 to the
    # others. An incomplete request gets 422 whatever the token: seen on the real GitHub.
    $branch = '{"ref":"refs/heads/probe","sha":"' + ('0' * 40) + '"}'
    $canWrite = (Invoke-Api "$GitHubApi/repos/$Repo/git/refs" $token 'Post' $branch).Status -notin 403, 404
    if (-not $canWrite -and (Invoke-Api "$GitHubApi/repos/$Repo/actions/secrets" $token).Status -ne 200) { break }
    Write-Problem 'This token has too many rights, such as "Secrets" or "Contents: write". Create another one from the page that is already filled in.'
  }
  Set-RepoSecret 'APPROVAL_TOKEN' $token
  Save-ExpirationDate 'APPROVAL_TOKEN' $user
}

function Save-ClaudeToken {
  if (-not (Get-Command claude -ErrorAction SilentlyContinue)) { throw 'The "claude" command cannot be found. Tell Claude Code about it.' }
  Write-Line 'A Claude page is about to open: authorize, then copy the token shown here, which starts with "sk-ant-oat".'
  Write-Line 'It is used for the automatic reviews, on the quota of your plan. It is valid for one year.'
  & claude setup-token
  while ($true) {
    $token = Read-Token '^sk-ant-oat\d\d-[\w-]{60,}$'
    Write-Line 'Trying the token, about 10 seconds...'
    $ErrorActionPreference = 'Continue'
    $env:CLAUDE_CODE_OAUTH_TOKEN = $token
    try { $reply = '' | & claude -p 'Reply with OK only.' --model haiku 2>&1 | ForEach-Object { "$_" } }
    finally { Remove-Item Env:\CLAUDE_CODE_OAUTH_TOKEN }
    $ErrorActionPreference = 'Stop'
    if ($LASTEXITCODE -eq 0) { break }
    Write-Problem "Claude answered: $($reply -join ' ')"
    if ("$reply" -notmatch '401|authenticat|token') { # A used-up quota, for example, says nothing about the token.
      if ((Wait-Enter 'Enter to copy the token again, k to keep this one') -eq 'k') { break }
    }
  }
  Set-RepoSecret 'CLAUDE_CODE_OAUTH_TOKEN' $token
  Set-RepoVariable 'CLAUDE_CODE_OAUTH_TOKEN_EXPIRES' (Get-Date).AddDays(364).ToString('yyyy-MM-dd')
}

function Save-CloudflareToken {
  $rights = '[{"key":"d1","type":"edit"},{"key":"workers_scripts","type":"edit"},{"key":"account_settings","type":"read"}]'
  Start-Process ("https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=$([uri]::EscapeDataString($rights))&accountId=*&zoneId=all&name=Factory%20$(Get-Date -Format 'yyyy-MM-dd')")
  Write-Line 'The page is already filled in, except one choice. Under "Account Resources", replace "All accounts" with your account.'
  Write-Line 'Then go on to the summary, and create the token.'
  Write-Line 'It puts the applications and their databases online.'
  while ($true) {
    $token = Read-Token '^[\w-]{40,}$'
    $check = Invoke-Api "$CloudflareApi/user/tokens/verify" $token
    if ($check.Status -ne 200 -or $check.Body.result.status -ne 'active') { Write-Problem "Cloudflare refuses this token (answer $($check.Status)). Create another one."; continue }
    $accounts = @((Invoke-Api "$CloudflareApi/accounts" $token).Body.result | Where-Object { $_ })
    if ($accounts.Count -eq 0) { Write-Problem 'This token sees no Cloudflare account. Create another one from the page that is already filled in.'; continue }
    $account = $accounts[0]
    if ($accounts.Count -gt 1) {
      for ($i = 0; $i -lt $accounts.Count; $i++) { Write-Line "$($i + 1). $($accounts[$i].name)" }
      do { $choice = (Wait-Enter 'Number of the Cloudflare account to use') -as [int] } until ($choice -ge 1 -and $choice -le $accounts.Count)
      $account = $accounts[$choice - 1]
    }
    $missing = 'd1/database', 'workers/scripts' |
      Where-Object { (Invoke-Api "$CloudflareApi/accounts/$($account.id)/$_" $token).Status -ne 200 }
    if (-not $missing) { break }
    Write-Problem "This token lacks some rights: $($missing -join ', '). Create another one from the page that is already filled in."
  }
  Set-RepoSecret 'CLOUDFLARE_API_TOKEN' $token
  Set-RepoVariable 'CLOUDFLARE_ACCOUNT_ID' $account.id
}

function Save-Tokens {
  $tokens = [ordered]@{
    FACTORY_TOKEN           = @('Factory', { Save-FactoryToken })
    APPROVAL_TOKEN          = @('Approval', { Save-ApprovalToken })
    CLAUDE_CODE_OAUTH_TOKEN = @('Claude', { Save-ClaudeToken })
    CLOUDFLARE_API_TOKEN    = @('Cloudflare', { Save-CloudflareToken })
  }
  $saved = @(Invoke-Gh secret list --repo $Repo --env $SecretEnvironment --json name --jq '.[].name')
  foreach ($name in $tokens.Keys) {
    $label, $save = $tokens[$name]
    Write-Host "`n  $label token"
    if ($saved -contains $name -and (Wait-Enter 'Already saved. Enter to keep it, r to replace it') -ne 'r') { continue }
    & $save
    Write-Success "$label token saved."
  }
}

# ---------- Steps 4 to 6 ----------

function Confirm-Budget {
  Start-Process 'https://github.com/settings/billing'
  Write-Line 'Click "Budgets and alerts".'
  Write-Line 'The "Actions" budget must be $0, with "Stop usage when budget limit is reached" checked.'
  Write-Line 'If it does not exist, create it with "New budget". That way, GitHub can never charge you.'
  $null = Wait-Enter
}

function Get-SetupMessage([string]$File) {
  return [System.IO.File]::ReadAllText((Join-Path $PSScriptRoot "projects/$File"))
}

function New-ClaudeProjects {
  $projects = [ordered]@{
    'Amélioration' = 'improvement.md'
    'Réserve 1'    = 'dedicated.md'
    'Réserve 2'    = 'dedicated.md'
    'Réserve 3'    = 'dedicated.md'
  }
  Start-Process 'https://claude.ai/code/projects/browse'
  Write-Line 'Create 4 empty Projects. For each one, this script copies the name, then the message to send.'
  foreach ($name in $projects.Keys) {
    Write-Host ''
    Set-Clipboard -Value $name
    Write-Line "« $name »: create a new Project and paste its name. Fill in nothing else."
    $null = Wait-Enter 'Enter when its conversation is open'
    Set-Clipboard -Value (Get-SetupMessage $projects[$name])
    Write-Line 'The message is copied: paste it in this conversation and send it.'
    $null = Wait-Enter 'Enter when it is sent'
  }
  Write-Host ''
  Write-Line 'Wait until the 4 Projects have answered "Ready".'
  $null = Wait-Enter 'Enter when they have'
  Set-Clipboard -Value (Get-SetupMessage 'main.md')
  Write-Line 'Last message copied: open your main Project, « Gestion Projets », paste it and send it.'
  Write-Line 'It is going to write to the 4 others. Answer "Always allow" to each request.'
  $null = Wait-Enter
}

function Disable-Connectors {
  Write-Line 'Without this setting, all the agents get your connectors (Gmail, Drive, Calendar, Shopify...), even to write.'
  Write-Line 'In « Gestion Projets », open the thread "Connectors".'
  Write-Line 'Click the "+" next to the message box, then "Connectors", and turn them all off.'
  Write-Line 'Your new Claude chats will also start without them. You turn them back on in the same place, one by one.'
  $null = Wait-Enter
}

# ---------- Main ----------

$Steps = @(
  @{ Title = 'The GitHub account of the agents'; Run = { Install-AgentsAccount } }
  @{ Title = 'Connect Claude to this account'; Run = { Connect-ClaudeToGitHub } }
  @{ Title = 'The other tokens'; Run = { Save-Tokens } }
  @{ Title = 'The GitHub budget'; Run = { Confirm-Budget } }
  @{ Title = 'The Claude Projects'; Run = { New-ClaudeProjects } }
  @{ Title = 'The connectors'; Run = { Disable-Connectors } }
)

# Progress lives in a repository variable, so that Claude can read it too.
function Get-DoneSteps {
  return @("$(Get-RepoVariable 'SETUP')" -split ',' | Where-Object { $_ } | ForEach-Object { [int]$_ })
}

function Start-Setup {
  if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { throw 'The "gh" command cannot be found.' }
  $login = Invoke-Gh api user --jq .login
  if ($login -ne $Owner) { throw "`"gh`" is signed in to the account $login instead of $Owner. Run: gh auth switch" }

  $done = Get-DoneSteps
  if ($Status) {
    for ($i = 1; $i -le $Steps.Count; $i++) {
      Write-Line "$i. $($Steps[$i - 1].Title): $(if ($done -contains $i) { 'done' } else { 'to do' })"
    }
    return
  }

  $todo = if ($Step) { @($Step) } else { @(1..$Steps.Count | Where-Object { $done -notcontains $_ }) }
  foreach ($number in $todo) {
    Write-Host "`nStep $number of $($Steps.Count): $($Steps[$number - 1].Title)`n" -ForegroundColor Cyan
    & $Steps[$number - 1].Run
    $done = @(@($done) + $number | Sort-Object -Unique)
    Set-RepoVariable 'SETUP' ($done -join ',')
  }
  if ($done.Count -eq $Steps.Count) {
    Write-Host "`nSetup complete." -ForegroundColor Green
    Write-Line 'Tell Claude Code that the setup is done: the connections get tested next.'
  }
}

if ($MyInvocation.InvocationName -ne '.') {
  try { Start-Setup }
  catch [System.OperationCanceledException] { Write-Host "`nStopped. Run .\setup.ps1 again to go on from this step." }
  catch {
    Write-Host "`nProblem: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host 'Run .\setup.ps1 again to go on from this step.'
    exit 1
  }
}
