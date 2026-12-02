#!/usr/bin/env python3
"""Atualiza apenas a validação de horas no fonte Backend atual, com backup.
Uso: python3 aplicar_backend.py /caminho/SysLegioMariae-BackEnd
"""
import pathlib, re, sys, shutil, datetime
if len(sys.argv) != 2:
    sys.exit('Uso: python3 aplicar_backend.py /caminho/SysLegioMariae-BackEnd')
raiz = pathlib.Path(sys.argv[1]).expanduser().resolve()
arquivo = raiz / 'src/services/unidade.service.ts'
if not arquivo.is_file():
    sys.exit(f'Arquivo não encontrado: {arquivo}')
fonte = arquivo.read_text(encoding='utf-8')
assinatura = 'function validarHorasDistanciaConselho(valor: unknown): string | null {'
if fonte.count(assinatura) != 1:
    sys.exit('A função de validação não foi localizada de forma única. Nenhuma alteração realizada.')
inicio = fonte.index(assinatura)
fim = fonte.find('\nfunction ', inicio + len(assinatura))
if fim == -1:
    sys.exit('Não foi possível delimitar a função com segurança. Nenhuma alteração realizada.')
trecho = fonte[inicio:fim]
if '999:59' in trecho and r'\d{1,3}' in trecho:
    print('Backend já atualizado; nenhuma alteração necessária.')
    sys.exit(0)
padrao_regex = r'/^\d{1,2}:[0-5]\d$/'
if trecho.count(padrao_regex) != 1 or trecho.count('até 99:59') != 1:
    sys.exit('Validação diferente da versão conhecida. Nenhuma alteração realizada; revisão manual necessária.')
novo_trecho = trecho.replace(padrao_regex, r'/^\d{1,3}:[0-5]\d$/')
novo_trecho = novo_trecho.replace('Use HH:MM (até 99:59; minutos de 00 a 59).',
                                 'Use H:MM, HH:MM ou HHH:MM (até 999:59; minutos de 00 a 59).')
fonte_novo = fonte[:inicio] + novo_trecho + fonte[fim:]
fonte_novo = fonte_novo.replace('/** Duração de deslocamento: até 99 horas e 59 minutos, formato HHH:MM. */',
                               '/** Duração de deslocamento: até 999 horas e 59 minutos, formato H:MM a HHH:MM. */')
backup = arquivo.with_name(arquivo.name + '.bak-999h59-' + datetime.datetime.now().strftime('%Y%m%d%H%M%S'))
shutil.copy2(arquivo, backup)
arquivo.write_text(fonte_novo, encoding='utf-8')
print(f'Atualizado: {arquivo}\nBackup: {backup}')
