"""
Renovação da inscrição (marcada na linha do catecúmeno na turma, normalmente pelo catequista no portal).

- Sim     → grava o valor das Catequese Settings (se a linha ainda não tem valor) e a data de hoje.
- Isento  → conta como renovado, valor 0.
- Não / vazio → limpa valor e data.
O ano da renovação é o ano lectivo da turma (renovar em 2027 numa turma de 2026 conta para 2026).

Quem não renovou no ano anterior (por_renovar_do_ano_anterior) é só uma lembrança: lê-se da turma
antiga, não entra nas contas da renovação deste ano e desaparece quando a antiga for marcada.
"""

import frappe
from frappe.utils import flt, today

from portal.catequese.utils import definicao

RENOVADO = ("Sim", "Isento")


def valor_padrao():
    return flt(definicao("valor_renovacao"))


def por_renovar_do_ano_anterior(ano):
    """(ano anterior, {catecúmeno: linha da turma antiga}) dos que não renovaram no ano antes de `ano`.

    Mesmas regras da página Renovações: não se espera renovação de desistentes, de quem saiu da turma
    nem da fase do Crisma. Basta ter renovado numa das turmas desse ano. Se nesse ano ninguém tem
    renovação marcada (ainda não se registava), não há ninguém a lembrar."""
    anterior = frappe.db.sql_list("SELECT name FROM `tabAno Lectivo` WHERE name < %s ORDER BY name DESC LIMIT 1", ano or "")
    if not anterior:
        return None, {}
    anterior = anterior[0]
    linhas = frappe.db.sql("""
        SELECT tc.name AS linha, tc.catecumeno, tc.estado, tc.pre_avaliacao, tc.renovacao, tc.parent AS turma,
               t.fase, t.catequista
        FROM `tabTurma Catecumenos` tc JOIN `tabTurma` t ON t.name = tc.parent AND t.ano_lectivo = %s
        WHERE tc.parenttype = 'Turma' AND tc.parentfield = 'lista_catecumenos' AND IFNULL(tc.catecumeno, '') != ''
    """, anterior, as_dict=True)
    renovaram = {l.catecumeno for l in linhas if l.renovacao in RENOVADO}
    if not renovaram:
        return anterior, {}
    fases_crisma = set(frappe.get_all("Fase", filters={"fase_de_sacramento": 1, "sacramento": "Crisma"}, pluck="name"))
    return anterior, {
        l.catecumeno: l for l in linhas
        if l.catecumeno not in renovaram and l.estado != "Inativo" and l.pre_avaliacao != "Desistente"
        and l.fase not in fases_crisma
    }


def _set(linha, campo, valor):
    if isinstance(linha, dict):
        linha[campo] = valor
    else:
        linha.set(campo, valor)


def preencher(linha):
    """Acerta valor_renovacao e data_renovacao conforme a renovação. `linha` é um Document ou um dict."""
    r = linha.get("renovacao") or ""
    if r == "Sim":
        if not flt(linha.get("valor_renovacao")):
            _set(linha, "valor_renovacao", valor_padrao())
        if not linha.get("data_renovacao"):
            _set(linha, "data_renovacao", today())
    elif r == "Isento":
        _set(linha, "valor_renovacao", 0)
        if not linha.get("data_renovacao"):
            _set(linha, "data_renovacao", today())
    else:
        _set(linha, "valor_renovacao", 0)
        _set(linha, "data_renovacao", None)
        _set(linha, "renovacao_coordenacao", 0)
    return linha
