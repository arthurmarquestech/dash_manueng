# Cliente da API de indicadores GlobalThings (POP Power BI, versao 1.0).
# Autenticacao: cabecalho X-API-KEY.
#
# Exemplos:
#   .\consultar.ps1 tipos
#   .\consultar.ps1 equipamentos -ApenasAtivos true -IncluirComponentes false -IncluirCustoSubstituicao false -ListaEmpresaId 0
#   .\consultar.ps1 os -TipoManutencao Todos -Periodo MesAtual -ListaEmpresaId 0 -SituacaoOs 0
#   .\consultar.ps1 cronograma -DataInicio 2026-01-01 -DataFim 2026-10-08 -ListaEmpresaId 0
#   .\consultar.ps1 backlog
#   .\consultar.ps1 raw -Caminho "/api/pbi/v1/tipo_manutencao?apenasAtivos=true&tipo=Todos"

[CmdletBinding()]
param(
    [Parameter(Position = 0, Mandatory = $true)]
    [ValidateSet(
        "os",
        "equipamentos",
        "cronograma",
        "tipos",
        "anexos-equipamento",
        "anexos-os",
        "backlog",
        "producao-planejada",
        "producao-demandada",
        "raw"
    )]
    [string]$Consulta,

    [ValidateSet("Todos", "ApenasPreventiva", "ApenasCorretiva")]
    [string]$TipoManutencao = "Todos",

    [ValidateSet(
        "Todos", "SemanaAtual", "MesAtual", "MesCorrente", "MesAnterior",
        "AnoAtual", "AnoCorrente", "AnoAnterior", "DoisAnosAtuais", "DoisAnosCorrente"
    )]
    [string]$Periodo = "Todos",

    [string]$ListaEmpresaId,
    [string[]]$Oficinas,
    [string[]]$SituacaoOs,
    [string[]]$TiposManutencoes,

    [ValidateSet("true", "false")]
    [string]$ApenasAtivos = "true",
    [ValidateSet("true", "false")]
    [string]$IncluirComponentes = "false",
    [ValidateSet("true", "false")]
    [string]$IncluirCustoSubstituicao = "false",

    [string]$DataInicio,
    [string]$DataFim,

    [ValidateSet("Todos", "ApenasPreventiva", "ApenasCorretiva", "Apenas Preventiva", "Apenas Corretiva")]
    [string]$Tipo = "Todos",

    [string[]]$EmpresaIds,
    [string[]]$SetoresIds,
    [string[]]$EquipamentosId,
    [string[]]$FamiliaEquipamentosIds,
    [string[]]$ModeloIds,
    [string[]]$FabricantesIds,
    [string[]]$TiposDocumentosIds,
    [string[]]$Tags,
    [string[]]$NSeries,
    [string[]]$Patrimonios,
    [string]$DataCadastroEquipamentoInicio,
    [string]$DataCadastroEquipamentoFim,
    [string]$DataInclusaoInicio,
    [string]$DataInclusaoFim,
    [string[]]$TiposManutencoesIds,
    [string[]]$SituacaoOsAnexo,
    [string[]]$OficinasIds,
    [string]$DataAberturaOSInicial,
    [string]$DataAberturaOSFim,

    [string]$Caminho,
    [int]$Limite = 20,
    [switch]$Salvar
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
} catch {
}

function Import-DotEnv {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) {
        throw "Arquivo .env nao encontrado em $Path. Copie .env.example para .env e preencha GT_BASE_URL e GT_API_KEY."
    }
    Get-Content -LiteralPath $Path -Encoding UTF8 | ForEach-Object {
        $line = $_.Trim()
        if ($line -eq "" -or $line.StartsWith("#")) { return }
        $idx = $line.IndexOf("=")
        if ($idx -lt 1) { return }
        $name = $line.Substring(0, $idx).Trim()
        $value = $line.Substring($idx + 1).Trim().Trim('"').Trim("'")
        Set-Item -Path "Env:$name" -Value $value
    }
}

function Get-EnvOrDefault {
    param([string]$Name, [string]$Default = "")
    $value = [Environment]::GetEnvironmentVariable($Name)
    if ([string]::IsNullOrWhiteSpace($value)) { return $Default }
    return $value
}

function Add-QueryValue {
    param(
        [System.Collections.Generic.List[string]]$Parts,
        [string]$Name,
        [object]$Values
    )
    if ($null -eq $Values) { return }
    foreach ($value in @($Values)) {
        if ($null -eq $value) { continue }
        $text = [string]$value
        if ($text -eq "") { continue }
        $Parts.Add(("{0}={1}" -f [uri]::EscapeDataString($Name), [uri]::EscapeDataString($text)))
    }
}

function Convert-ToApiDate {
    param([string]$Value, [string]$Label)
    if ([string]::IsNullOrWhiteSpace($Value)) {
        throw "Informe $Label no formato yyyy-MM-dd. A API recebe MM/dd/yyyy, como no exemplo do POP."
    }
    $parsed = $null
    $styles = [Globalization.DateTimeStyles]::None
    $culture = [Globalization.CultureInfo]::InvariantCulture
    if (-not [datetime]::TryParseExact($Value, "yyyy-MM-dd", $culture, $styles, [ref]$parsed)) {
        if (-not [datetime]::TryParseExact($Value, "MM/dd/yyyy", $culture, $styles, [ref]$parsed)) {
            throw "$Label invalida: '$Value'. Use yyyy-MM-dd."
        }
    }
    return $parsed.ToString("MM/dd/yyyy", $culture)
}

function Invoke-GlobalThings {
    param([string]$RelativePath)

    $base = (Get-EnvOrDefault "GT_BASE_URL").TrimEnd("/")
    $key = Get-EnvOrDefault "GT_API_KEY"
    if ([string]::IsNullOrWhiteSpace($base) -or $base -match "site[_-]?cliente") {
        throw "GT_BASE_URL nao configurada. Edite o arquivo .env com a URL real do ambiente (sem /api no final)."
    }
    if ([string]::IsNullOrWhiteSpace($key)) {
        throw "GT_API_KEY nao configurada. Edite o arquivo .env com o token do cabecalho X-API-KEY."
    }

    $url = "{0}{1}" -f $base, $RelativePath
    Write-Host "GET $url"
    try {
        $response = Invoke-WebRequest -Uri $url -Method Get -UseBasicParsing -Headers @{
            "X-API-KEY" = $key
            "Accept"    = "application/json"
        }
    } catch {
        $detail = $_.Exception.Message
        if ($_.Exception.Response) {
            $reader = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream())
            $body = $reader.ReadToEnd()
            $reader.Close()
            if (-not [string]::IsNullOrWhiteSpace($body)) {
                $detail = "$detail`n$body"
            }
        }
        throw "Falha na consulta.`n$detail"
    }

    $content = $response.Content
    $parsed = $null
    try {
        $parsed = $content | ConvertFrom-Json
    } catch {
        $parsed = $content
    }
    return $parsed
}

function Write-ConsultaResult {
    param(
        [object]$Data,
        [string]$Nome
    )

    $records = $Data
    if ($null -ne $Data -and $Data.PSObject.Properties.Name -contains "value") {
        $records = $Data.value
    }

    $count = $null
    if ($null -eq $records) {
        $count = 0
    } elseif ($records -is [System.Array] -or $records -is [System.Collections.IList]) {
        $count = @($records).Count
    }

    if ($null -ne $count) {
        Write-Host "Registros: $count"
        $slice = @($records)
        if ($Limite -gt 0 -and $slice.Count -gt $Limite) {
            Write-Host "Exibindo os primeiros $Limite. Use -Limite 0 para listar todos."
            $slice = $slice[0..($Limite - 1)]
        }
        if ($slice.Count -gt 0 -and $slice[0] -is [pscustomobject]) {
            $slice | Format-Table -AutoSize | Out-String -Width 220 | Write-Host
        } else {
            $slice | ConvertTo-Json -Depth 8 | Write-Host
        }
    } else {
        $Data | ConvertTo-Json -Depth 8 | Write-Host
    }

    if ($Salvar) {
        $dir = Join-Path $PSScriptRoot "output"
        if (-not (Test-Path -LiteralPath $dir)) {
            New-Item -ItemType Directory -Path $dir | Out-Null
        }
        $file = Join-Path $dir ("{0}-{1}.json" -f $Nome, (Get-Date -Format "yyyyMMdd-HHmmss"))
        $Data | ConvertTo-Json -Depth 30 | Set-Content -LiteralPath $file -Encoding UTF8
        Write-Host "Resposta completa salva em $file"
    }
}

Import-DotEnv -Path (Join-Path $PSScriptRoot ".env")

$empresaPadrao = Get-EnvOrDefault "GT_EMPRESA_ID" "0"
$oficinaPadrao = Get-EnvOrDefault "GT_OFICINA_ID"
if ([string]::IsNullOrWhiteSpace($ListaEmpresaId)) { $ListaEmpresaId = $empresaPadrao }
if (($null -eq $Oficinas -or $Oficinas.Count -eq 0) -and -not [string]::IsNullOrWhiteSpace($oficinaPadrao)) {
    $Oficinas = @($oficinaPadrao)
}

$parts = New-Object "System.Collections.Generic.List[string]"
$rota = $null

switch ($Consulta) {
    "os" {
        $rota = "/api/pbi/v1/listagem_analitica_das_os"
        Add-QueryValue $parts "tipoManutencao" $TipoManutencao
        Add-QueryValue $parts "periodo" $Periodo
        Add-QueryValue $parts "listaEmpresaId" $ListaEmpresaId
        Add-QueryValue $parts "Oficinas" $Oficinas
        Add-QueryValue $parts "tiposManutencoes" $TiposManutencoes
        if ($null -eq $SituacaoOs -or $SituacaoOs.Count -eq 0) { $SituacaoOs = @("0") }
        Add-QueryValue $parts "situacaoOs" $SituacaoOs
    }
    "backlog" {
        $rota = "/api/pbi/v1/listagem_analitica_das_os"
        Add-QueryValue $parts "tipoManutencao" "Todos"
        Add-QueryValue $parts "periodo" "Todos"
        Add-QueryValue $parts "listaEmpresaId" $ListaEmpresaId
        Add-QueryValue $parts "Oficinas" $Oficinas
        Add-QueryValue $parts "situacaoOs" @("1", "2")
    }
    "producao-planejada" {
        $rota = "/api/pbi/v1/listagem_analitica_das_os"
        Add-QueryValue $parts "tipoManutencao" "Todos"
        Add-QueryValue $parts "periodo" "DoisAnosCorrente"
        Add-QueryValue $parts "listaEmpresaId" $ListaEmpresaId
        Add-QueryValue $parts "tiposManutencoes" @("2", "6", "17", "18")
        Add-QueryValue $parts "situacaoOs" @("1", "2", "3")
        Add-QueryValue $parts "Oficinas" $Oficinas
    }
    "producao-demandada" {
        $rota = "/api/pbi/v1/listagem_analitica_das_os"
        Add-QueryValue $parts "tipoManutencao" "Todos"
        Add-QueryValue $parts "periodo" "DoisAnosCorrente"
        Add-QueryValue $parts "listaEmpresaId" $ListaEmpresaId
        Add-QueryValue $parts "tiposManutencoes" @("1", "3", "8", "22", "23", "25", "26")
        Add-QueryValue $parts "situacaoOs" @("1", "2", "3")
        Add-QueryValue $parts "Oficinas" $Oficinas
    }
    "equipamentos" {
        $rota = "/api/pbi/v1/equipamentos"
        Add-QueryValue $parts "apenasAtivos" $ApenasAtivos
        Add-QueryValue $parts "incluirComponentes" $IncluirComponentes
        Add-QueryValue $parts "incluirCustoSubstituicao" $IncluirCustoSubstituicao
        Add-QueryValue $parts "listaEmpresaId" $ListaEmpresaId
    }
    "cronograma" {
        $rota = "/api/pbi/v1/cronograma"
        Add-QueryValue $parts "dataInicio" (Convert-ToApiDate $DataInicio "DataInicio")
        Add-QueryValue $parts "dataFim" (Convert-ToApiDate $DataFim "DataFim")
        Add-QueryValue $parts "listaEmpresaId" $ListaEmpresaId
    }
    "tipos" {
        $rota = "/api/pbi/v1/tipo_manutencao"
        Add-QueryValue $parts "apenasAtivos" $ApenasAtivos
        Add-QueryValue $parts "tipo" $Tipo
    }
    "anexos-equipamento" {
        $rota = "/api/pbi/v1/anexos_equipamento"
        if ($null -eq $EmpresaIds -or $EmpresaIds.Count -eq 0) { $EmpresaIds = @($ListaEmpresaId) }
        Add-QueryValue $parts "filtros.empresaIds" $EmpresaIds
        Add-QueryValue $parts "filtros.setoresIds" $SetoresIds
        Add-QueryValue $parts "filtros.equipamentosId" $EquipamentosId
        Add-QueryValue $parts "filtros.familiaEquipamentosIds" $FamiliaEquipamentosIds
        Add-QueryValue $parts "filtros.modeloIds" $ModeloIds
        Add-QueryValue $parts "filtros.fabricantesIds" $FabricantesIds
        Add-QueryValue $parts "filtros.tiposDocumentosIds" $TiposDocumentosIds
        Add-QueryValue $parts "filtros.tags" $Tags
        Add-QueryValue $parts "filtros.nSeries" $NSeries
        Add-QueryValue $parts "filtros.patrimonios" $Patrimonios
        Add-QueryValue $parts "filtros.dataCadastroEquipamentoInicio" $DataCadastroEquipamentoInicio
        Add-QueryValue $parts "filtros.dataCadastroEquipamentoFim" $DataCadastroEquipamentoFim
        Add-QueryValue $parts "filtros.dataInclusaoInicio" $DataInclusaoInicio
        Add-QueryValue $parts "filtros.dataInclusaoFim" $DataInclusaoFim
    }
    "anexos-os" {
        $rota = "/api/pbi/v1/anexos_os"
        if ($null -eq $EmpresaIds -or $EmpresaIds.Count -eq 0) { $EmpresaIds = @($ListaEmpresaId) }
        Add-QueryValue $parts "filtros.empresaIds" $EmpresaIds
        Add-QueryValue $parts "filtros.tiposManutencoesIds" $TiposManutencoesIds
        Add-QueryValue $parts "filtros.situacaoOS" $SituacaoOsAnexo
        Add-QueryValue $parts "filtros.oficinasIds" $OficinasIds
        Add-QueryValue $parts "filtros.tiposDocumentosIds" $TiposDocumentosIds
        Add-QueryValue $parts "filtros.dataAberturaOSInicial" $DataAberturaOSInicial
        Add-QueryValue $parts "filtros.dataAberturaOSFim" $DataAberturaOSFim
    }
    "raw" {
        if ([string]::IsNullOrWhiteSpace($Caminho)) {
            throw "Informe -Caminho com o caminho relativo, por exemplo /api/pbi/v1/equipamentos?apenasAtivos=true&incluirComponentes=false&incluirCustoSubstituicao=false&listaEmpresaId=0"
        }
        if (-not $Caminho.StartsWith("/")) { $Caminho = "/$Caminho" }
        $rota = $Caminho
    }
}

$query = ""
if ($parts.Count -gt 0) {
    $query = "?" + ($parts -join "&")
}

$resultado = Invoke-GlobalThings -RelativePath ($rota + $query)
Write-ConsultaResult -Data $resultado -Nome $Consulta
