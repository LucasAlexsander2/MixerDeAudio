# Roteiro de tela da Fase 18 (Tela e mouse fluidos): so o que depende do app publicado de verdade; as regras puras estao nos testes unitarios.
#   18.1 Medicao real: qualidade Fluida por 5 s com ponteiro ao vivo (cur 0, pv 1): quadros por segundo (meta >= 30) e tempo por etapa
#        (copiar, cursor, jpeg) lidos da linha "tela encerrada" do log. Os numeros vao para o fase-18.md.
#   18.2 Ponteiro ao vivo: com pv 1 e o ponteiro parado, so a primeira posicao chega (se o usuario mexer o mouse durante o caso, a
#        regra "uma so" nao vale e o caso confere so que chegou ao menos uma, no maximo 62 por segundo); os quadros vem sem texto de cursor.
#   18.3 Imagem desligada: ao fechar o canal o log tem "tela encerrada" e, depois disso, nenhuma linha nova de tela (nada captura).
#   18.x Sem regressao: rodar tambem roteiro-f15c (sem pv, igual a antes) e roteiro-f17, cada um por si (cada um guarda e devolve o config).
# Usa o build publicado em publicado\ (publique antes). Sem teclas nem cliques reais, sem trazer janela para a frente: so linha de comando do app
# e o celular de teste (celular.cs) em 127.0.0.1. A captura da tela e real, so de leitura, e a imagem nunca e gravada em disco.
# NAO confere os pixels: que o quadro com cur 0 nao tem o cursor desenhado fica para o olho do usuario (U2) ou uma captura avulsa.
# SEGURANCA: o app roda SEMPRE com --teste-oculto --celular-local --teste-pc (sem janela nem icone). Nenhuma tecla, clique ou acao real no PC.
# BackupConfig/RestoreConfig guardam e devolvem o config.json e o registro; nada mata o roteiro no meio (esperas por condicao).
. "$PSScriptRoot\lib.ps1"
$ErrorActionPreference = 'Stop'
$falhas = 0
$tempoTotal = [Diagnostics.Stopwatch]::StartNew()
Add-Type -AssemblyName System.Windows.Forms
function Resultado([string]$caso, [bool]$ok, [string]$detalhe) {
  if (-not $ok) { $script:falhas++ }
  '{0} {1}: {2}' -f $(if ($ok) { 'OK   ' } else { 'FALHA' }), $caso, $detalhe
}
function Pronto([string]$arquivo) { WaitFor { (Test-Path $arquivo) -and ((Get-Content $arquivo -Encoding utf8 -ErrorAction SilentlyContinue) -contains 'PRONTO') } 5 }
# Ultima linha "tela encerrada" do log, ja com os numeros (ou $null). Os campos antigos vem primeiro, depois "etapas: ...".
function EncerradaF18 {
  $inv = [Globalization.CultureInfo]::InvariantCulture
  $pat = 'celular: tela encerrada \((\d+) quadros, (\d+) iguais, (\d+) ms por quadro, (\w+)\) etapas: copiar ([\d.]+) ms, cursor ([\d.]+) ms, jpeg ([\d.]+) ms; ([\d.]+) quadros por segundo'
  $l = @(LogLines | ForEach-Object { [regex]::Match($_, $pat) } | Where-Object { $_.Success })
  if ($l.Count -eq 0) { return $null }
  $g = $l[$l.Count - 1].Groups
  [pscustomobject]@{ Quadros = [int]$g[1].Value; Iguais = [int]$g[2].Value; Ms = [int]$g[3].Value; Q = $g[4].Value
    Copiar = [double]::Parse($g[5].Value, $inv); Cursor = [double]::Parse($g[6].Value, $inv); Jpeg = [double]::Parse($g[7].Value, $inv); Qps = [double]::Parse($g[8].Value, $inv) }
}
function PosMouse { $p = [Windows.Forms.Cursor]::Position; '{0},{1}' -f $p.X, $p.Y }

$seg = $null; $arq = Join-Path $script:out 'f18-segurar.txt'
$difFinal = @('o RestoreConfig nao rodou'); $backupFeito = $false
try {
  StopAll
  PrepararFerramentas
  BackupConfig
  $backupFeito = $true
  "backup guardado: config.json existia=$($script:backup.ConfigExiste); Run MixerDeAudio=$(RegTexto $script:backup.Run); StartupApproved MixerDeAudio=$(RegTexto $script:backup.Aprovado)"

  $porta = LigarFerramentas @('tela', 'entrada')
  if (-not $porta) { throw 'o servidor do celular nao ligou (sem linha no log)' }
  AssertModoTestePc
  $pa = CelularParear $porta '123456'
  if ($pa.Status -ne 200 -or -not $pa.Chave) { throw "o pareamento falhou ($($pa.Status))" }

  # o celular A fica conectado (sessao de controle) durante os casos da tela: so ele pode abrir o canal /tela/ws
  $seg = CelularSegurar $porta $pa.Chave $arq 300
  if (-not (Pronto $arq)) { throw 'o celular de teste nao conectou' }

  # 18.1 Medicao: Fluida, cur 0, pv 1 (campos: qualidade:tela:largura:segundos:ok:cur:p:pv)
  $n0 = LogCount 'celular: tela encerrada'
  $r1 = CelularTela $porta $pa.Chave 'fluida:0:960:5:ok:0:-:pv'
  $p1 = $r1.Passos | Select-Object -First 1
  $enc1 = WaitFor { (LogCount 'celular: tela encerrada') -gt $n0 } 15
  $l1 = EncerradaF18
  $qps1 = if ($p1 -and $p1.Seg -gt 0) { [math]::Round($p1.Quadros / $p1.Seg, 1) } else { 0 }
  $ok1 = [bool]($r1.Fim -and $null -eq $r1.Fechou -and $null -ne $p1 -and $p1.Quadros -ge 1 -and $p1.Jpeg -and $enc1 -and $null -ne $l1 -and $l1.Q -eq 'fluida')
  $meta = if ($qps1 -ge 30) { 'meta >= 30 atingida' } else { 'abaixo da meta de 30 (tela parada pula quadros iguais; confira o log)' }
  Resultado '18.1 Medicao da Fluida' $ok1 "5 s: $($p1.Quadros) quadros ($qps1 qps no celular de teste; $meta), $($p1.W)x$($p1.H), media $($p1.Bytes) bytes; log: $($l1.Quadros) quadros, $($l1.Iguais) iguais, $($l1.Ms) ms por quadro, $($l1.Qps) qps; etapas em ms: copiar $($l1.Copiar), cursor $($l1.Cursor) (esperado 0), jpeg $($l1.Jpeg); fechou=$($r1.Fechou)"
  if ($l1 -and $l1.Cursor -gt 0.5) { $script:falhas++; "FALHA 18.1b cursor desenhado com cur 0: $($l1.Cursor) ms por quadro (esperado ~0)" }

  # 18.2 Ponteiro ao vivo, ponteiro parado: so a primeira posicao chega
  $pos0 = PosMouse
  $r2 = CelularTela $porta $pa.Chave 'normal:0:960:4:ok:0:-:pv'
  $pos1 = PosMouse
  $p2 = $r2.Passos | Select-Object -First 1
  $parado = ($pos0 -eq $pos1)
  $okTextos = if ($parado) { $p2.Textos -eq 1 } else { ($p2.Textos -ge 1 -and $p2.Textos -le 250) }
  $ok2 = [bool]($r2.Fim -and $null -eq $r2.Fechou -and $null -ne $p2 -and $p2.Quadros -ge 1 -and $p2.Jpeg -and $p2.Fora -eq 0 -and $okTextos)
  Resultado '18.2 Ponteiro ao vivo' $ok2 "pv 1 e cur 0 por 4 s: $($p2.Quadros) quadros JPEG=$($p2.Jpeg); textos {p:[x,y]} recebidos=$($p2.Textos); mouse parado durante o caso=$parado ($pos0 -> $pos1; parado: esperado 1 texto); fora de 0..1=$($p2.Fora) (esperado 0); fechou=$($r2.Fechou)"

  # 18.3 Imagem desligada = canal fechado: "tela encerrada" e nada de novo depois
  $nEnc = LogCount 'celular: tela encerrada'; $nComp = LogCount 'celular: tela compartilhada'
  $r3 = CelularTela $porta $pa.Chave 'eco:0:640:2:ok:0:-:pv'
  $enc3 = WaitFor { (LogCount 'celular: tela encerrada') -gt $nEnc } 15
  $linhas0 = (LogLines).Count
  Start-Sleep -Seconds 3
  $linhasNovas = @((LogLines) | Select-Object -Skip $linhas0)
  $novasTela = @($linhasNovas | Where-Object { $_ -match 'celular: tela' })
  $ok3 = [bool]($r3.Fim -and $enc3 -and (LogCount 'celular: tela encerrada') -eq ($nEnc + 1) -and (LogCount 'celular: tela compartilhada') -eq ($nComp + 1) -and $novasTela.Count -eq 0)
  Resultado '18.3 Imagem desligada' $ok3 "canal fechado pelo celular de teste: 'tela encerrada' registrada=$enc3; em 3 s depois, linhas novas de tela=$($novasTela.Count) (esperado 0); fechou=$($r3.Fechou)"

  $errosLog = @(LogLines | Where-Object { $_ -match 'ERRO' })
  "     erros no log: $($errosLog.Count)"
  $errosLog | ForEach-Object { "     $_" }
  if ($errosLog.Count -gt 0) { $script:falhas++ }
  "     18.x: rode a seguir roteiro-f15c.ps1 e roteiro-f17.ps1 (cada um por si)"
  Cmd '--fechar'
}
catch {
  $script:falhas++
  "FALHA (excecao): $($_.Exception.Message)"
  "     em: $($_.InvocationInfo.PositionMessage -replace '\s+', ' ')"
}
finally {
  # nunca mata o celular de teste: pede para soltar e espera
  if ($seg) { try { CelularSoltar $seg $arq } catch {} }
  Remove-Item $arq, "$arq.parar", "$arq.err" -Force -ErrorAction SilentlyContinue
  StopAll
  if ($backupFeito) { $difFinal = @(RestoreConfig) }
  Resultado 'Final Configuracao e registro iguais aos de antes' ([bool]($difFinal.Count -eq 0)) "config.json=$(if ($script:backup.ConfigExiste) { 'restaurado' } else { 'nao existia (apagado)' }); Run MixerDeAudio=$(RegTexto $script:backup.Run); StartupApproved MixerDeAudio=$(RegTexto $script:backup.Aprovado); diferencas=[$($difFinal -join '; ')]"
  "processos restantes: app=$((AppProcs).Count) celular=$(@(Get-Process celular -ErrorAction SilentlyContinue).Count)"
  if ((AppProcs).Count -ne 0) { $script:falhas++ }
  ReabrirAppDoUsuario
  'tempo do roteiro: {0:N0} s; falhas: {1}' -f $tempoTotal.Elapsed.TotalSeconds, $falhas
}
if ($falhas -gt 0) { exit 1 }
