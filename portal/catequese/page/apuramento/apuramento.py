"""
Página Apuramento: fechar as turmas de uma fase e criar as do ano seguinte, passo a passo.

Não tem regras próprias: cria (ou reaproveita o rascunho) e SUBMETE um documento
"Apuramento de Turmas" — as regras, validações e o "cancelar = desfazer" são os desse documento
(doctype/apuramento_de_turmas). A pré-visualização é a do formulário
(apuramento_turmas.preview_distribuicao) e a lista de catecúmenos vem do mesmo
carregar_catecumenos_das_turmas. A pauta (Transita/Permanece/Desistente) continua a ser a da lista
de cada turma: mudar aqui grava na turma (página Turmas, guardar_linhas).
"""

import json

import frappe
from frappe import _
from frappe.utils import cint

from portal.catequese import descer_fase
from portal.catequese.apuramento_turmas import carregar_catecumenos_das_turmas, preview_distribuicao
from portal.catequese.page.turmas.turmas import FORA, _assert_coordenador
from portal.catequese.utils import (MOTIVO_DE_DESISTENTE, MOTIVO_TALVEZ_DESISTENTE, ano_actual, motivos_sugeridos,
                                    ordem_fase, ordenar_fases, tamanhos_turma)

DT = "Apuramento de Turmas"
RESULTADOS = ("Transita", "Permanece", "Desistente")
DESTINOS = ("Adicionar às Turmas Existentes", "Criar Novas Turmas")
DISTRIBUICOES = ("Redistribuir", "Manter Estrutura")
CAMPOS_ITEM = ("catecumeno", "nome_catecumeno", "status", "encarregado", "contacto", "data_de_nascimento",
               "idade", "sexo", "resultado", "turma_nome")


def _seguinte(ano):
    """O ano lectivo seguinte (os anos são números: 2025 → 2026) e se já existe."""
    s = str(cint(ano) + 1) if cint(ano) else ""
    return s, bool(s and frappe.db.exists("Ano Lectivo", s))


def _apuradas(turmas):
    """{turma: apuramento submetido que a fechou}"""
    if not turmas:
        return {}
    return dict(frappe.db.sql("""
        SELECT apt.turma, ap.name FROM `tabApuramento Turmas Table` apt
        JOIN `tabApuramento de Turmas` ap ON ap.name = apt.parent
        WHERE ap.docstatus = 1 AND apt.incluir = 1 AND apt.turma IN %(t)s""", {"t": tuple(turmas)}))


def _linhas(turmas):
    """Linhas das listas das turmas, com o estado do registo (para a pauta)."""
    if not turmas:
        return []
    return frappe.db.sql("""
        SELECT tc.name AS linha, tc.parent AS turma, tc.catecumeno, tc.estado, tc.pre_avaliacao,
               tc.motivo_permanencia, tc.motivo_desistencia, tc.transita_automatico, IFNULL(c.status, '') AS status
        FROM `tabTurma Catecumenos` tc LEFT JOIN `tabCatecumeno` c ON c.name = tc.catecumeno
        WHERE tc.parenttype = 'Turma' AND tc.parent IN %(t)s AND IFNULL(tc.catecumeno, '') != ''
        ORDER BY tc.parent, tc.idx""", {"t": tuple(turmas)}, as_dict=True)


def _conta(linhas):
    """Pauta das linhas que contam (não saíram nem terminaram)."""
    c = {"total": 0, "Transita": 0, "Permanece": 0, "Desistente": 0, "sem": 0}
    for l in linhas:
        if (l.estado or "") == "Inativo" or l.status in FORA:
            continue
        c["total"] += 1
        if l.pre_avaliacao in RESULTADOS:
            c[l.pre_avaliacao] += 1
        else:
            c["sem"] += 1
    return c


def _docs(ano, fase=None):
    filtros = {"ano_lectivo_actual": ano}
    if fase:
        filtros["fase_actual"] = fase
    return frappe.get_all(DT, filters=filtros, fields=["name", "fase_actual", "docstatus", "modified"],
                          order_by="modified desc", limit_page_length=0)


def _regra_fase(fase):
    f = frappe.db.get_value("Fase", fase, ["name", "ordem", "fase_seguinte_transita", "fase_seguinte_permanece",
                                           "fase_de_sacramento", "sacramento"], as_dict=True) or frappe._dict()
    sacramento, desce = descer_fase.regra_do_apuramento(fase)
    f.update({"sacramento_apuramento": sacramento, "fase_desce": desce})
    return f


@frappe.whitelist()
def get_resumo(ano=None):
    """Cada fase do ano: turmas, pauta e se já foi apurada."""
    _assert_coordenador()
    ano = ano or ano_actual()
    seguinte, seguinte_existe = _seguinte(ano)

    turmas = frappe.get_all("Turma", filters={"ano_lectivo": ano}, fields=["name", "fase", "status"],
                            limit_page_length=0)
    apuradas = _apuradas([t.name for t in turmas])
    linhas = _linhas([t.name for t in turmas if t.status == "Activo" and t.name not in apuradas])
    docs = _docs(ano)

    fases = []
    for nome in sorted({t.fase for t in turmas if t.fase}):
        regra = _regra_fase(nome)
        das = [t for t in turmas if t.fase == nome]
        abertas = [t.name for t in das if t.status == "Activo" and t.name not in apuradas]
        fases.append({
            "fase": nome,
            "ordem": ordem_fase(nome, regra.get("ordem")),
            "fase_seguinte": regra.get("fase_seguinte_transita"),
            "fase_permanece": regra.get("fase_seguinte_permanece") or nome,
            "turmas": len(das),
            "abertas": len(abertas),
            "apuradas": sum(1 for t in das if t.name in apuradas),
            "pauta": _conta([l for l in linhas if l.turma in abertas]),
            "documentos": [d for d in docs if d.fase_actual == nome],
        })
    fases.sort(key=lambda f: (f["ordem"], f["fase"]))
    return {
        "ano": ano,
        "anos": frappe.get_all("Ano Lectivo", pluck="name", order_by="name desc", limit_page_length=0),
        "seguinte": seguinte,
        "seguinte_existe": seguinte_existe,
        "fases": fases,
    }


def _totais_ano_seguinte(seguinte, fases):
    fases = [f for f in dict.fromkeys(fases) if f]
    if not (seguinte and fases):
        return []
    turmas = frappe.get_all("Turma", filters={"ano_lectivo": seguinte, "fase": ["in", fases], "status": "Activo"},
                            fields=["name", "fase"], order_by="name asc", limit_page_length=0)
    conta = {}
    for l in _linhas([t.name for t in turmas]):
        if (l.estado or "") != "Inativo" and l.status not in FORA:
            conta[l.turma] = conta.get(l.turma, 0) + 1
    return [{"name": t.name, "fase": t.fase, "total": conta.get(t.name, 0)} for t in turmas]


@frappe.whitelist()
def get_fase(ano, fase):
    """Tudo o que é preciso para apurar uma fase: turmas, catecúmenos com a pauta, regras e opções."""
    _assert_coordenador()
    seguinte, seguinte_existe = _seguinte(ano)
    regra = _regra_fase(fase)

    turmas = frappe.get_all("Turma", filters={"ano_lectivo": ano, "fase": fase},
                            fields=["name", "status", "catequista", "catequista_adj", "dia", "hora", "local"],
                            order_by="name asc", limit_page_length=0)
    apuradas = _apuradas([t.name for t in turmas])
    abertas = [t.name for t in turmas if t.status == "Activo" and t.name not in apuradas]
    linhas = _linhas(abertas)
    for t in turmas:
        t.apurada_em = apuradas.get(t.name)
        t.aberta = t.name in abertas
        t.pauta = _conta([l for l in linhas if l.turma == t.name]) if t.aberta else None

    # os catecúmenos exactamente como o documento os vai carregar
    itens = carregar_catecumenos_das_turmas(json.dumps([{"turma": t, "incluir": 1} for t in abertas])) if abertas else []
    por_linha = {(l.turma, l.catecumeno): l for l in linhas}
    sacramento, desce = regra.sacramento_apuramento, regra.fase_desce
    sem_sac = descer_fase.sem_sacramento([i["catecumeno"] for i in itens], sacramento) if itens else set()
    for i in itens:
        l = por_linha.get((i["turma_nome"], i["catecumeno"]))
        i["linha"] = l.linha if l else None
        i["motivo_permanencia"] = l.motivo_permanencia if l else None
        i["motivo_desistencia"] = l.motivo_desistencia if l else None
        i["automatico"] = bool(l and cint(l.transita_automatico))
        i["desce"] = i["catecumeno"] in sem_sac

    minimo, ideal, maximo = (cint(x) for x in tamanhos_turma())
    fase_permanece = regra.get("fase_seguinte_permanece") or fase
    return {
        "ano": ano,
        "seguinte": seguinte,
        "seguinte_existe": seguinte_existe,
        "fase": fase,
        "regra": {
            "fase_seguinte": regra.get("fase_seguinte_transita"),
            "fase_permanece": fase_permanece,
            "sacramento": sacramento,
            "fase_desce": desce,
        },
        "turmas": turmas,
        "itens": itens,
        "opcoes": {
            "destino_repetentes": DESTINOS[0], "tipo_distribuicao": DISTRIBUICOES[0],
            "tamanho_minimo": minimo, "tamanho_ideal": ideal, "tamanho_maximo": maximo,
            "fase_permanece": fase_permanece,
        },
        "ano_seguinte": _totais_ano_seguinte(seguinte, [regra.get("fase_seguinte_transita"), fase_permanece, desce]),
        "documentos": _docs(ano, fase),
        "fases": ordenar_fases(frappe.get_all("Fase", pluck="name", limit_page_length=0)),
        "motivos": motivos_sugeridos(),
        "motivo_desistente": {"certa": MOTIVO_DE_DESISTENTE, "talvez": MOTIVO_TALVEZ_DESISTENTE},
    }


def _itens(turmas):
    return carregar_catecumenos_das_turmas(json.dumps([{"turma": t, "incluir": 1} for t in turmas]))


def _opcoes(opcoes):
    o = frappe.parse_json(opcoes) or {}
    padrao = tamanhos_turma()
    return frappe._dict({
        "destino_repetentes": o.get("destino_repetentes") if o.get("destino_repetentes") in DESTINOS else DESTINOS[0],
        "tipo_distribuicao": o.get("tipo_distribuicao") if o.get("tipo_distribuicao") in DISTRIBUICOES else DISTRIBUICOES[0],
        "tamanho_minimo": cint(o.get("tamanho_minimo")) or cint(padrao[0]),
        "tamanho_ideal": cint(o.get("tamanho_ideal")) or cint(padrao[1]),
        "tamanho_maximo": cint(o.get("tamanho_maximo")) or cint(padrao[2]),
        "fase_permanece": o.get("fase_permanece"),
    })


def _turmas_validas(ano, fase, turmas):
    turmas = [t for t in (frappe.parse_json(turmas) or []) if t]
    if not turmas:
        frappe.throw(_("Escolha pelo menos uma turma."))
    dados = {t.name: t for t in frappe.get_all("Turma", filters={"name": ["in", turmas]},
                                               fields=["name", "ano_lectivo", "fase"])}
    fora = [t for t in turmas if t not in dados
            or (str(dados[t].ano_lectivo), dados[t].fase) != (str(ano), fase)]
    if fora:
        frappe.throw(_("Estas turmas não são de {0} {1}: {2}").format(fase, ano, ", ".join(fora)))
    return turmas


@frappe.whitelist()
def pre_visualizar(ano, fase, turmas, opcoes):
    _assert_coordenador()
    turmas = _turmas_validas(ano, fase, turmas)
    o = _opcoes(opcoes)
    seguinte, _existe = _seguinte(ano)
    itens = _itens(turmas)
    r = preview_distribuicao(
        json.dumps(itens, default=str), o.tamanho_minimo, o.tamanho_ideal, o.tamanho_maximo,
        o.tipo_distribuicao == "Manter Estrutura", o.destino_repetentes, seguinte,
        o.fase_permanece or _regra_fase(fase).get("fase_seguinte_permanece") or fase)
    r["desistentes"] = sorted(i["catecumeno"] for i in itens if i.get("resultado") == "Desistente")
    # só os nomes (a página não precisa do resto)
    for chave in ("turmas_transitam", "turmas_permanecem", "turmas_descem"):
        for t in r.get(chave) or []:
            t["catecumenos"] = [c.get("catecumeno") for c in t.get("catecumenos") or []]
    return r


def _nome_livre(ano, fase):
    base = f"APT-{ano}-{fase}"
    nome, n = base, 1
    while frappe.db.exists(DT, nome):
        n += 1
        nome = f"{base}-{n}"
    return nome


@frappe.whitelist()
def executar(ano, fase, turmas, opcoes):
    """Cria (ou reaproveita o rascunho desta fase e ano) e submete o Apuramento de Turmas.
    Se alguma validação do documento falhar, nada fica feito."""
    _assert_coordenador()
    turmas = _turmas_validas(ano, fase, turmas)
    o = _opcoes(opcoes)
    regra = _regra_fase(fase)
    seguinte, existe = _seguinte(ano)
    if not existe:
        frappe.throw(_("O ano lectivo {0} ainda não existe. Crie-o na página Abrir/Encerrar Ano.").format(seguinte))

    rascunho = frappe.get_all(DT, filters={"ano_lectivo_actual": ano, "fase_actual": fase, "docstatus": 0},
                              pluck="name", order_by="modified desc", limit=1)
    doc = frappe.get_doc(DT, rascunho[0]) if rascunho else frappe.new_doc(DT)
    doc.update({
        "ano_lectivo_actual": ano,
        "ano_lectivo_seguinte": seguinte,
        "fase_actual": fase,
        "fase_seguinte": regra.get("fase_seguinte_transita"),
        "fase_seguinte_permanece": o.fase_permanece or regra.get("fase_seguinte_permanece") or fase,
        "destino_repetentes": o.destino_repetentes,
        "tipo_distribuicao": o.tipo_distribuicao,
        "tamanho_minimo": o.tamanho_minimo,
        "tamanho_ideal": o.tamanho_ideal,
        "tamanho_maximo": o.tamanho_maximo,
    })
    itens = _itens(turmas)
    doc.set("apuramento_turmas", [])
    for t in turmas:
        doc.append("apuramento_turmas", {"turma": t, "incluir": 1,
                                         "total_catecumenos": sum(1 for i in itens if i["turma_nome"] == t)})
    doc.set("apuramento_item", [])
    for i in itens:
        doc.append("apuramento_item", {c: i.get(c) for c in CAMPOS_ITEM})
    doc.set("apuramento_novas_turmas", [])
    doc.total_catecumenos = len(itens)

    if doc.is_new():
        # o nome do formulário (APT-{AA}-{fase}, pelo ano de hoje) repete-se de um ano para o outro
        doc.name = _nome_livre(ano, fase)
        doc.flags.name_set = True
        doc.insert()
    else:
        doc.save()
    doc.submit()
    return {
        "name": doc.name,
        "novas": [{"turma": t.turma, "total": t.total_catecumenos, "criada": cint(t.incluir),
                   "origem": t.turmas_origem} for t in doc.apuramento_novas_turmas if t.turma],
    }


@frappe.whitelist()
def desfazer(nome):
    """Cancela um apuramento submetido: tudo volta ao que era (ver ApuramentodeTurmas._desfazer)."""
    _assert_coordenador()
    doc = frappe.get_doc(DT, nome)
    if doc.docstatus != 1:
        frappe.throw(_("Este apuramento não está submetido."))
    doc.cancel()
    return {"name": doc.name, "fase": doc.fase_actual}
