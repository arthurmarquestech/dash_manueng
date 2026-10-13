# Servidor local do painel de manutencao (Unimed Maceio).
# Serve a interface em http://127.0.0.1:8787 e repassa as consultas para a API
# da GlobalThings, mantendo a chave X-API-KEY apenas no servidor.
# Uso: powershell -File .\app\servidor.ps1   (ou de duplo clique em iniciar.bat)

[CmdletBinding()]
param(
    [int]$Porta = 8787,
    [switch]$NaoAbrir,
    [switch]$Rede
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }

$raiz = Split-Path -Parent $PSScriptRoot
$publico = Join-Path $PSScriptRoot "public"
$arquivoEnv = Join-Path $raiz ".env"
$utf8 = New-Object System.Text.UTF8Encoding $false

$tipos = @{
    ".html" = "text/html; charset=utf-8"
    ".css"  = "text/css; charset=utf-8"
    ".js"   = "application/javascript; charset=utf-8"
    ".json" = "application/json; charset=utf-8"
    ".svg"  = "image/svg+xml"
    ".png"  = "image/png"
    ".jpg"  = "image/jpeg"
    ".jpeg" = "image/jpeg"
    ".ico"  = "image/x-icon"
    ".webp" = "image/webp"
}

function Read-Config {
    $cfg = @{ GT_BASE_URL = ""; GT_API_KEY = ""; GT_EMPRESA_ID = "0"; GT_OFICINA_ID = "" }
    if (Test-Path -LiteralPath $arquivoEnv) {
        Get-Content -LiteralPath $arquivoEnv -Encoding UTF8 | ForEach-Object {
            $linha = $_.Trim()
            if ($linha -eq "" -or $linha.StartsWith("#")) { return }
            $i = $linha.IndexOf("=")
            if ($i -lt 1) { return }
            $nome = $linha.Substring(0, $i).Trim()
            $valor = $linha.Substring($i + 1).Trim().Trim('"').Trim("'")
            $cfg[$nome] = $valor
        }
    }
    return $cfg
}

function Write-Config {
    param($Cfg)
    $linhas = @(
        "# Conexao com a API GlobalThings. Este arquivo nao deve ser compartilhado.",
        "GT_BASE_URL=$($Cfg.GT_BASE_URL)",
        "GT_API_KEY=$($Cfg.GT_API_KEY)",
        "GT_EMPRESA_ID=$($Cfg.GT_EMPRESA_ID)",
        "GT_OFICINA_ID=$($Cfg.GT_OFICINA_ID)"
    )
    foreach ($nome in ($Cfg.Keys | Where-Object { $_ -like "API_PBI_*" } | Sort-Object)) {
        $linhas += "$nome=$($Cfg[$nome])"
    }
    [System.IO.File]::WriteAllText($arquivoEnv, ($linhas -join "`r`n") + "`r`n", $utf8)
}

# Token de cada endpoint conhecido do POP. Endpoints novos usam o cabecalho X-Gt-Token.
$tokenPorEndpoint = @{
    "listagem_analitica_das_os" = "API_PBI_REL_OS_ANALITICO"
    "equipamentos"              = "API_PBI_REL_EQUIPAMENTOS"
    "cronograma"                = "API_PBI_REL_CRONO_MANU"
    "tipo_manutencao"           = "API_PBI_TIP_MANU"
}

function Get-TokenDoEndpoint {
    param($Ctx, $Cfg, [string]$Caminho)
    $nome = $Ctx.Request.Headers["X-Gt-Token"]
    if ($nome -and $nome -notmatch '^API_PBI_[A-Z0-9_]+$') { $nome = $null }
    if (-not $nome) {
        $ultimo = ($Caminho -split "/")[-1]
        if ($tokenPorEndpoint.ContainsKey($ultimo)) { $nome = $tokenPorEndpoint[$ultimo] }
    }
    $chave = ""
    if ($nome -and $Cfg.ContainsKey($nome)) { $chave = [string]$Cfg[$nome] }
    if ([string]::IsNullOrWhiteSpace($chave)) { $chave = [string]$Cfg.GT_API_KEY }
    return @{ nome = $nome; chave = $chave }
}

function Test-BaseUrl {
    param([string]$Url)
    if ([string]::IsNullOrWhiteSpace($Url)) { return $false }
    if ($Url -match "site[_-]?cliente") { return $false }
    return $Url -match "^https?://[^\s/]+"
}

function Send-Bytes {
    param($Ctx, [int]$Status, [string]$Tipo, [byte[]]$Bytes)
    $r = $Ctx.Response
    $r.StatusCode = $Status
    $r.ContentType = $Tipo
    $r.Headers.Add("Cache-Control", "no-store")
    $r.Headers.Add("X-Content-Type-Options", "nosniff")
    $r.ContentLength64 = $Bytes.Length
    if ($Ctx.Request.HttpMethod -ne "HEAD") {
        $r.OutputStream.Write($Bytes, 0, $Bytes.Length)
    }
    $r.OutputStream.Close()
}

function Send-Json {
    param($Ctx, [int]$Status, $Objeto)
    $json = ConvertTo-Json -InputObject $Objeto -Depth 6 -Compress
    Send-Bytes -Ctx $Ctx -Status $Status -Tipo "application/json; charset=utf-8" -Bytes ($utf8.GetBytes($json))
}

# Enderecos deste computador: quem acessa por eles esta na propria maquina (pode configurar).
$meusIps = @("127.0.0.1", "::1")
try {
    foreach ($a in [System.Net.Dns]::GetHostAddresses([System.Net.Dns]::GetHostName())) { $meusIps += $a.ToString() }
} catch { }

function Test-Local {
    param($Ctx)
    $remoto = $Ctx.Request.RemoteEndPoint
    if ($null -eq $remoto) { return $false }
    if ([System.Net.IPAddress]::IsLoopback($remoto.Address)) { return $true }
    return ($meusIps -contains $remoto.Address.ToString())
}

function Test-Origem {
    param($Ctx)
    $host_ = $Ctx.Request.Headers["Host"]
    if (-not $host_) { return $false }
    if ($Rede) {
        # Em modo rede qualquer nome ou IP e aceito, desde que a porta seja a do painel
        # e o Origin (quando existir) seja o proprio endereco acessado.
        if ($host_ -notmatch "^[A-Za-z0-9\.\-]+:$Porta$") { return $false }
        $origem = $Ctx.Request.Headers["Origin"]
        if ($origem -and $origem -ne "http://$host_") { return $false }
        return $true
    }
    $validos = @("127.0.0.1:$Porta", "localhost:$Porta")
    if ($validos -notcontains $host_) { return $false }
    $origem = $Ctx.Request.Headers["Origin"]
    if ($origem) {
        $okOrigem = @("http://127.0.0.1:$Porta", "http://localhost:$Porta")
        if ($okOrigem -notcontains $origem) { return $false }
    }
    return $true
}

function Read-Body {
    param($Ctx)
    $leitor = New-Object System.IO.StreamReader($Ctx.Request.InputStream, $utf8)
    try { return $leitor.ReadToEnd() } finally { $leitor.Close() }
}

function Invoke-Proxy {
    param($Ctx)
    $cfg = Read-Config
    $caminho = $Ctx.Request.Url.AbsolutePath.Substring(6)
    if (-not $caminho.StartsWith("/api/pbi/v1/")) {
        Send-Json $Ctx 400 @{ erro = "Caminho nao permitido." }
        return
    }
    if (-not (Test-BaseUrl $cfg.GT_BASE_URL)) {
        Send-Json $Ctx 409 @{ erro = "URL do ambiente nao configurada. Informe na aba Parametros." }
        return
    }
    $token = Get-TokenDoEndpoint -Ctx $Ctx -Cfg $cfg -Caminho $caminho
    if ([string]::IsNullOrWhiteSpace($token.chave)) {
        $quem = "este endpoint"
        if ($token.nome) { $quem = $token.nome }
        Send-Json $Ctx 409 @{ erro = "Token nao configurado para $quem. Informe na aba Parametros." }
        return
    }
    $url = $cfg.GT_BASE_URL.TrimEnd("/") + $caminho + $Ctx.Request.Url.Query
    try {
        $resp = Invoke-WebRequest -Uri $url -Method Get -UseBasicParsing -TimeoutSec 240 -Headers @{
            "X-API-KEY" = $token.chave
            "Accept"    = "application/json"
        }
        $bytes = $resp.RawContentStream.ToArray()
        Send-Bytes -Ctx $Ctx -Status 200 -Tipo "application/json; charset=utf-8" -Bytes $bytes
    } catch {
        $status = 502
        $detalhe = $_.Exception.Message
        $resposta = $null
        try { $resposta = $_.Exception.Response } catch { }
        if ($resposta) {
            try { $status = [int]$resposta.StatusCode } catch { }
            try {
                $leitor = New-Object System.IO.StreamReader($resposta.GetResponseStream(), $utf8)
                $corpo = $leitor.ReadToEnd()
                $leitor.Close()
                if (-not [string]::IsNullOrWhiteSpace($corpo)) { $detalhe = $corpo }
            } catch { }
        }
        if ($detalhe.Length -gt 600) { $detalhe = $detalhe.Substring(0, 600) }
        $titulo = switch ($status) {
            401 { "A API recusou a chave (401). Confira o token X-API-KEY." }
            403 { "A chave nao tem acesso a este endpoint (403)." }
            404 { "Endpoint nao encontrado (404). Confira a URL base." }
            default { "A API respondeu com falha ($status)." }
        }
        Send-Json $Ctx $status @{ erro = $titulo; detalhe = $detalhe }
    }
}

$arquivoPrefs = Join-Path (Join-Path $raiz "dados") "preferencias.json"

# Regras de unidade e percentuais de despesa, compartilhados por todos que abrem o painel.
function Invoke-Prefs {
    param($Ctx)
    if ($Ctx.Request.HttpMethod -eq "GET") {
        $texto = "{}"
        if (Test-Path -LiteralPath $arquivoPrefs) { $texto = [System.IO.File]::ReadAllText($arquivoPrefs, $utf8) }
        Send-Bytes -Ctx $Ctx -Status 200 -Tipo "application/json; charset=utf-8" -Bytes ($utf8.GetBytes($texto))
        return
    }
    if ($Ctx.Request.HttpMethod -eq "POST") {
        if (-not (Test-Local $Ctx)) {
            Send-Json $Ctx 403 @{ erro = "Somente o computador que hospeda o painel pode alterar estas configuracoes." }
            return
        }
        $corpo = Read-Body $Ctx
        if ($corpo.Length -gt 60000) { Send-Json $Ctx 413 @{ erro = "Conteudo grande demais." }; return }
        $dados = $corpo | ConvertFrom-Json
        $saida = @{ regras = ""; despesas = @() }
        if ($dados.PSObject.Properties.Name -contains "regras") { $saida.regras = [string]$dados.regras }
        if ($dados.PSObject.Properties.Name -contains "despesas" -and $null -ne $dados.despesas) {
            $lista = @()
            foreach ($d in @($dados.despesas)) {
                $n = 0.0
                if ($d.unidade -and [double]::TryParse(([string]$d.percentual), [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$n)) {
                    $lista += @{ unidade = [string]$d.unidade; percentual = $n }
                }
            }
            $saida.despesas = $lista
        }
        $pasta = Split-Path -Parent $arquivoPrefs
        if (-not (Test-Path -LiteralPath $pasta)) { New-Item -ItemType Directory -Path $pasta | Out-Null }
        [System.IO.File]::WriteAllText($arquivoPrefs, (ConvertTo-Json -InputObject $saida -Depth 5), $utf8)
        Send-Json $Ctx 200 @{ ok = $true }
        return
    }
    Send-Json $Ctx 405 @{ erro = "Metodo nao permitido." }
}

function Invoke-Config {
    param($Ctx)
    $cfg = Read-Config
    $local = Test-Local $Ctx
    if ($Ctx.Request.HttpMethod -eq "GET") {
        $host_ = ""
        if ($local -and (Test-BaseUrl $cfg.GT_BASE_URL)) { $host_ = $cfg.GT_BASE_URL }
        $tokens = @{}
        foreach ($nome in ($cfg.Keys | Where-Object { $_ -like "API_PBI_*" })) {
            $tokens[$nome] = (-not [string]::IsNullOrWhiteSpace([string]$cfg[$nome]))
        }
        $temOs = ($tokens.ContainsKey("API_PBI_REL_OS_ANALITICO") -and $tokens["API_PBI_REL_OS_ANALITICO"]) -or (-not [string]::IsNullOrWhiteSpace($cfg.GT_API_KEY))
        Send-Json $Ctx 200 @{
            configurado = ((Test-BaseUrl $cfg.GT_BASE_URL) -and $temOs)
            baseUrl     = $host_
            temChave    = (-not [string]::IsNullOrWhiteSpace($cfg.GT_API_KEY))
            tokens      = $tokens
            empresaId   = $cfg.GT_EMPRESA_ID
            oficinaId   = $cfg.GT_OFICINA_ID
            remoto      = (-not $local)
        }
        return
    }
    if ($Ctx.Request.HttpMethod -eq "POST") {
        if (-not $local) {
            Send-Json $Ctx 403 @{ erro = "Somente o computador que hospeda o painel pode alterar a conexao." }
            return
        }
        $dados = (Read-Body $Ctx) | ConvertFrom-Json
        foreach ($nome in @("baseUrl", "apiKey", "empresaId", "oficinaId")) {
            if (-not ($dados.PSObject.Properties.Name -contains $nome)) {
                $dados | Add-Member -NotePropertyName $nome -NotePropertyValue $null
            }
        }
        $base = ([string]$dados.baseUrl).Trim().TrimEnd("/")
        if ($base -ne "" ) {
            $base = $base -replace "/api(/pbi(/v1)?)?$", ""
            if (-not (Test-BaseUrl $base)) {
                Send-Json $Ctx 400 @{ erro = "URL invalida. Use o formato https://servidor.exemplo.com.br" }
                return
            }
            $cfg.GT_BASE_URL = $base
        }
        $chave = ([string]$dados.apiKey).Trim()
        if ($chave -ne "") { $cfg.GT_API_KEY = $chave }
        if ($dados.PSObject.Properties.Name -contains "tokens" -and $null -ne $dados.tokens) {
            foreach ($p in $dados.tokens.PSObject.Properties) {
                $valor = ([string]$p.Value).Trim()
                if ($p.Name -match '^API_PBI_[A-Z0-9_]+$' -and $valor -ne "" -and $valor -match '^[A-Za-z0-9\-_\.]+$') {
                    $cfg[$p.Name] = $valor
                }
            }
        }
        if ($null -ne $dados.empresaId -and ([string]$dados.empresaId).Trim() -ne "") { $cfg.GT_EMPRESA_ID = ([string]$dados.empresaId).Trim() }
        if ($null -ne $dados.oficinaId) { $cfg.GT_OFICINA_ID = ([string]$dados.oficinaId).Trim() }
        Write-Config $cfg
        Send-Json $Ctx 200 @{ ok = $true }
        return
    }
    Send-Json $Ctx 405 @{ erro = "Metodo nao permitido." }
}

function Send-Estatico {
    param($Ctx)
    $caminho = $Ctx.Request.Url.LocalPath
    if ($caminho -eq "/") { $caminho = "/index.html" }
    $relativo = $caminho.TrimStart("/").Replace("/", "\")
    $arquivo = [System.IO.Path]::GetFullPath((Join-Path $publico $relativo))
    $base = [System.IO.Path]::GetFullPath($publico)
    if (-not $arquivo.StartsWith($base, [StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path -LiteralPath $arquivo -PathType Leaf)) {
        Send-Bytes -Ctx $Ctx -Status 404 -Tipo "text/plain; charset=utf-8" -Bytes ($utf8.GetBytes("Nao encontrado"))
        return
    }
    $ext = [System.IO.Path]::GetExtension($arquivo).ToLowerInvariant()
    $tipo = "application/octet-stream"
    if ($tipos.ContainsKey($ext)) { $tipo = $tipos[$ext] }
    Send-Bytes -Ctx $Ctx -Status 200 -Tipo $tipo -Bytes ([System.IO.File]::ReadAllBytes($arquivo))
}

$listener = $null
$tcp = $null
if ($Rede) {
    # Modo rede: servidor HTTP minimo sobre TcpListener. Nao exige administrador
    # (o HttpListener exigiria para escutar fora do 127.0.0.1).
    $codigoTcp = @'
using System;
using System.Collections.Specialized;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;

namespace PainelTcp
{
    public class Req
    {
        public string HttpMethod;
        public Uri Url;
        public NameValueCollection Headers = new NameValueCollection();
        public IPEndPoint RemoteEndPoint;
        public Stream InputStream;
    }

    public class Resp
    {
        public int StatusCode = 200;
        public string ContentType = "text/plain";
        public long ContentLength64 = -1;
        public NameValueCollection Headers = new NameValueCollection();
        public Stream OutputStream;
        public bool Enviada = false;
    }

    public class Saida : MemoryStream
    {
        public Resp R;
        public TcpClient Cli;

        protected override void Dispose(bool disposing)
        {
            if (disposing && !R.Enviada)
            {
                R.Enviada = true;
                Enviar(this.ToArray());
            }
            base.Dispose(disposing);
        }

        public void Enviar(byte[] corpo)
        {
            try
            {
                StringBuilder sb = new StringBuilder();
                sb.Append("HTTP/1.1 ").Append(R.StatusCode).Append(" ").Append(Texto(R.StatusCode)).Append("\r\n");
                sb.Append("Content-Type: ").Append(R.ContentType).Append("\r\n");
                long tam = R.ContentLength64 >= 0 ? R.ContentLength64 : corpo.Length;
                sb.Append("Content-Length: ").Append(tam).Append("\r\n");
                foreach (string k in R.Headers.AllKeys)
                {
                    sb.Append(k).Append(": ").Append(R.Headers[k]).Append("\r\n");
                }
                sb.Append("Connection: close\r\n\r\n");
                byte[] cab = Encoding.ASCII.GetBytes(sb.ToString());
                Stream net = Cli.GetStream();
                net.Write(cab, 0, cab.Length);
                if (corpo.Length > 0) net.Write(corpo, 0, corpo.Length);
                net.Flush();
                try { Cli.Client.Shutdown(SocketShutdown.Send); } catch (Exception) { }
            }
            catch (Exception) { }
            try { Cli.Close(); } catch (Exception) { }
        }

        static string Texto(int c)
        {
            switch (c)
            {
                case 200: return "OK";
                case 400: return "Bad Request";
                case 403: return "Forbidden";
                case 404: return "Not Found";
                case 405: return "Method Not Allowed";
                case 409: return "Conflict";
                case 413: return "Payload Too Large";
                case 500: return "Internal Server Error";
                case 502: return "Bad Gateway";
                default: return "Status";
            }
        }
    }

    public class Ctx
    {
        public Req Request = new Req();
        public Resp Response = new Resp();
        public Saida Corpo;

        public void Fechar()
        {
            if (!Response.Enviada)
            {
                Response.StatusCode = 500;
                Response.ContentLength64 = -1;
                Corpo.Close();
            }
        }
    }

    public static class Servidor
    {
        static int FimCabecalho(byte[] b, int len)
        {
            for (int i = 3; i < len; i++)
            {
                if (b[i - 3] == 13 && b[i - 2] == 10 && b[i - 1] == 13 && b[i] == 10) return i + 1;
            }
            return -1;
        }

        public static Ctx Ler(TcpClient c)
        {
            try
            {
                c.ReceiveTimeout = 15000;
                c.SendTimeout = 60000;
                Stream s = c.GetStream();
                byte[] buf = new byte[40000];
                int len = 0;
                int fim = -1;
                while (fim < 0)
                {
                    int n = s.Read(buf, len, buf.Length - len);
                    if (n <= 0) { c.Close(); return null; }
                    len += n;
                    fim = FimCabecalho(buf, len);
                    if (fim < 0 && len >= buf.Length) { c.Close(); return null; }
                }
                string cab = Encoding.GetEncoding(28591).GetString(buf, 0, fim);
                string[] linhas = cab.Split(new string[] { "\r\n" }, StringSplitOptions.None);
                string[] p = linhas[0].Split(' ');
                if (p.Length < 2 || !p[1].StartsWith("/")) { c.Close(); return null; }

                Ctx x = new Ctx();
                x.Request.HttpMethod = p[0].ToUpperInvariant();
                for (int i = 1; i < linhas.Length; i++)
                {
                    int d = linhas[i].IndexOf(':');
                    if (d > 0) x.Request.Headers.Add(linhas[i].Substring(0, d).Trim(), linhas[i].Substring(d + 1).Trim());
                }
                string host = x.Request.Headers["Host"];
                if (string.IsNullOrEmpty(host)) host = "localhost";
                x.Request.Url = new Uri("http://" + host + p[1]);
                x.Request.RemoteEndPoint = (IPEndPoint)c.Client.RemoteEndPoint;

                int tam = 0;
                string cl = x.Request.Headers["Content-Length"];
                if (!string.IsNullOrEmpty(cl) && !int.TryParse(cl, out tam)) { c.Close(); return null; }
                if (tam < 0 || tam > 200000) { c.Close(); return null; }
                byte[] corpo = new byte[tam];
                int tem = Math.Min(len - fim, tam);
                if (tem > 0) Array.Copy(buf, fim, corpo, 0, tem);
                while (tem < tam)
                {
                    int n = s.Read(corpo, tem, tam - tem);
                    if (n <= 0) { c.Close(); return null; }
                    tem += n;
                }
                x.Request.InputStream = new MemoryStream(corpo);

                Saida o = new Saida();
                o.R = x.Response;
                o.Cli = c;
                x.Response.OutputStream = o;
                x.Corpo = o;
                return x;
            }
            catch (Exception)
            {
                try { c.Close(); } catch (Exception) { }
                return null;
            }
        }
    }
}
'@
    Add-Type -TypeDefinition $codigoTcp -Language CSharp

    $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    if ($admin) {
        $nomeRegra = "Painel Manutencao Unimed ($Porta)"
        try {
            $existe = netsh advfirewall firewall show rule name="$nomeRegra" 2>$null | Select-String "Regra|Rule"
            if (-not $existe) {
                netsh advfirewall firewall add rule name="$nomeRegra" dir=in action=allow protocol=TCP localport=$Porta profile=private,domain | Out-Null
            }
        } catch {
            Write-Host "Nao foi possivel criar a regra de firewall: $($_.Exception.Message)" -ForegroundColor Yellow
        }
    }
    $tcp = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Any, $Porta)
} else {
    $listener = New-Object System.Net.HttpListener
    $listener.Prefixes.Add("http://127.0.0.1:$Porta/")
}

function Get-Proximo {
    if ($null -ne $tcp) {
        while (-not $tcp.Pending()) { Start-Sleep -Milliseconds 40 }
        $cli = $tcp.AcceptTcpClient()
        return [PainelTcp.Servidor]::Ler($cli)
    }
    return $listener.GetContext()
}

try {
    if ($null -ne $tcp) { $tcp.Start() } else { $listener.Start() }
} catch {
    Write-Host "Nao foi possivel abrir a porta $Porta. Talvez o painel ja esteja aberto." -ForegroundColor Yellow
    Write-Host "Acesse http://127.0.0.1:$Porta ou use -Porta para escolher outra." -ForegroundColor Yellow
    if (-not $NaoAbrir) { Start-Process "http://127.0.0.1:$Porta" }
    exit 1
}

Write-Host ""
Write-Host "Painel de Manutencao - Unimed Maceio" -ForegroundColor Green
Write-Host "Neste computador: http://127.0.0.1:$Porta"
if ($Rede) {
    Write-Host "Para os colegas da rede, envie um destes links:" -ForegroundColor Green
    $enderecos = @()
    try {
        $enderecos = [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() |
            Where-Object { $_.OperationalStatus -eq "Up" -and $_.NetworkInterfaceType -ne "Loopback" } |
            ForEach-Object { $_.GetIPProperties().UnicastAddresses } |
            Where-Object { $_.Address.AddressFamily -eq "InterNetwork" -and -not $_.Address.ToString().StartsWith("169.254.") } |
            ForEach-Object { $_.Address.ToString() }
    } catch { }
    foreach ($ip in $enderecos) { Write-Host "   http://${ip}:$Porta" -ForegroundColor Cyan }
    Write-Host "   http://$([System.Net.Dns]::GetHostName()):$Porta  (pelo nome do computador)" -ForegroundColor Cyan
    $linhasLink = @($enderecos | ForEach-Object { "http://${_}:$Porta" }) + @("http://$([System.Net.Dns]::GetHostName()):$Porta")
    try {
        $pastaDados = Join-Path $raiz "dados"
        if (-not (Test-Path -LiteralPath $pastaDados)) { New-Item -ItemType Directory -Path $pastaDados | Out-Null }
        [System.IO.File]::WriteAllLines((Join-Path $pastaDados "links-rede.txt"), $linhasLink, $utf8)
    } catch { }
    Write-Host "O computador precisa ficar ligado com esta janela aberta. Configuracoes so podem ser alteradas aqui." -ForegroundColor DarkGray
    if (-not $admin) {
        Write-Host "Se o Windows perguntar sobre o Firewall, clique em Permitir acesso (redes privadas/de dominio). Sem permissao de administrador, se nao abrir para os colegas, o TI precisa liberar a porta $Porta." -ForegroundColor Yellow
    }
}
Write-Host "Para encerrar, feche esta janela ou pressione Ctrl+C."
Write-Host ""
if (-not $NaoAbrir) { Start-Process "http://127.0.0.1:$Porta" }

try {
    while ($true) {
        $ctx = Get-Proximo
        if ($null -eq $ctx) { continue }
        try {
            if (-not (Test-Origem $ctx)) {
                Send-Json $ctx 403 @{ erro = "Origem nao permitida." }
                continue
            }
            $caminho = $ctx.Request.Url.AbsolutePath
            if ($caminho.StartsWith("/proxy/")) {
                Invoke-Proxy $ctx
            } elseif ($caminho -eq "/local/config") {
                Invoke-Config $ctx
            } elseif ($caminho -eq "/local/prefs") {
                Invoke-Prefs $ctx
            } else {
                Send-Estatico $ctx
            }
        } catch {
            try { Send-Json $ctx 500 @{ erro = "Falha interna do servidor local."; detalhe = $_.Exception.Message } } catch { }
        }
        if ($null -ne $tcp) { try { $ctx.Fechar() } catch { } }
    }
} finally {
    if ($null -ne $tcp) { $tcp.Stop() }
    if ($null -ne $listener) { $listener.Stop(); $listener.Close() }
}
