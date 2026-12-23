"""
Página Turmas (coordenação): navegar pelas turmas de um ano e gerir cada uma num só ecrã,
em vez do formulário nativo.

Tudo o que muda passa pelas mesmas regras do formulário e das outras páginas:
- linhas da lista: grava-se a Turma (validate → valor/data da renovação, motivos da pauta,
  sincronização com o Catecúmeno);
- mudar de turma: mover_catecumenos_em_massa (a linha leva os dados do ano);
- acrescentar: só catecúmenos sem turma activa (como no formulário);
- problemas da turma: as verificações e correcções da página Qualidade dos Dados.

As contagens da pauta e das renovações seguem as regras das páginas Pauta e Renovações.
Quem não renovou no ano anterior vem só assinalado (renov_anterior): não entra nas contagens.
"""

import re

import frappe
from frappe import _
from frappe.utils import cint, formatdate, nowdate, strip_html

from portal.catequese.queries import turma_activa_de
from portal.catequese.renovacao import RENOVADO, por_renovar_do_ano_anterior
from portal.catequese.turma import adicionar_a_turma, mover_catecumenos_em_massa
from portal.catequese.utils import (ano_actual, mapa_ordem_fases, motivos_sugeridos, ordem_fase, ordenar_fases,
                                    tamanhos_turma)

FORA = ("Inactivo", "Inativo", "Transferido", "Crismado")


def _natural(texto):
    """"T2" antes de "T10"."""
    return [int(p) if p.isdigit() else p.lower() for p in re.split(r"(\d+)", texto or "")]
RESULTADOS = ("Transita", "Permanece", "Desistente")

# Campos editáveis: lidos da definição do DocType (um campo novo aparece sozinho nos diálogos
# "✎" da linha e "Editar" da turma, e o servidor aceita-o). Como no formulário: ficam de fora os
# escondidos, só de leitura e com permlevel > 0 — e os que o sistema gere (abaixo).
# (encarregado/contacto da linha vêm do catecúmeno mas são editáveis, e voltam para ele.)
GERIDOS_LINHA = {"catecumeno", "turma", "fase", "idade", "sexo", "data_de_nascimento"}
GERIDOS_TURMA = {"lista_catecumenos", "naming_series", "catequistas", "ano_lectivo", "fase", "status",
                 "catecismo", "contacto", "contacto_adj"}   # estes três vêm da fase e dos catequistas
LAYOUT = {"Section Break", "Column Break", "Tab Break"}
SEM_VALOR = LAYOUT | {"HTML", "Button", "Heading", "Image", "Fold", "Table", "Table MultiSelect"}
PROPRIEDADES = ("fieldname", "fieldtype", "label", "options", "description", "depends_on",
                "mandatory_depends_on", "reqd", "non_negative", "precision", "collapsible")


def campos_editaveis(doctype, geridos):
    """Definição dos campos editáveis (com as quebras de secção/coluna, para o diálogo ficar como
    o formulário). Secções e colunas sem campos editáveis desaparecem."""
    out = []
    for df in frappe.get_meta(doctype).fields:
        if df.fieldtype in LAYOUT:
            out.append({p: df.get(p) for p in ("fieldtype", "label", "collapsible") if df.get(p)})
            continue
        if (df.fieldtype in SEM_VALOR or df.fieldname in geridos or df.hidden or df.read_only
                or df.is_virtual or cint(df.permlevel) > 0):
            continue
        out.append({p: df.get(p) for p in PROPRIEDADES if df.get(p) not in (None, "", 0)})

    # tirar quebras que não têm campos até à quebra seguinte do mesmo nível ou superior
    limpo = []
    for i, df in enumerate(out):
        if df["fieldtype"] not in LAYOUT:
            limpo.append(df)
            continue
        fim = {"Column Break": LAYOUT, "Section Break": {"Section Break", "Tab Break"}, "Tab Break": {"Tab Break"}}
        resto = out[i + 1:]
        tem = False
        for d in resto:
            if d["fieldtype"] in fim[df["fieldtype"]]:
                break
            if d["fieldtype"] not in LAYOUT:
                tem = True
                break
        if tem and df["fieldtype"] != "Tab Break":   # separadores não existem nos diálogos
            limpo.append(df)
    while limpo and limpo[0]["fieldtype"] == "Column Break":
        limpo.pop(0)
    return limpo


def _nomes(campos):
    return {df["fieldname"] for df in campos if df.get("fieldname")}


def campos_linha():
    return campos_editaveis("Turma Catecumenos", GERIDOS_LINHA)


def campos_turma():
    return campos_editaveis("Turma", GERIDOS_TURMA)

# Verificações da Qualidade dos Dados que dizem respeito a uma turma:
# chave → (turmas a que o registo pertence, texto a mostrar)
PROBLEMAS = {
    "cat_fora_da_lista": (lambda r: [r.turma], lambda r: r.name),
    "cat_nome_antigo_na_turma": (lambda r: [r.turma],
                                 lambda r: f"{r.nome_antigo} → {r.sugestao or _('sem sugestão')}"),
    "cat_saiu_mas_na_turma": (lambda r: [r.turma], lambda r: f"{r.catecumeno} ({r.estado_catecumeno})"),
    "cat_turma_divergente": (lambda r: [r.turma_real],
                             lambda r: f"{r.name} ({_('registo')}: {r.turma or _('sem turma')})"),
    "cat_fase_divergente": (lambda r: [r.turma], lambda r: f"{r.name} ({_('fase')} {r.fase or '—'})"),
    "cat_varias_turmas": (lambda r: (r.turmas or "").split(", "), lambda r: f"{r.name} ({r.turmas})"),
}


def _assert_coordenador():
    if frappe.session.user == "Guest":
        frappe.throw(_("Não autenticado"), frappe.AuthenticationError)
    if not set(frappe.get_roles()) & {"System Manager", "Coordenador Catequese"}:
        frappe.throw(_("Sem permissão"), frappe.PermissionError)


def _activa(l):
    """A linha conta como catecúmeno da turma (não saiu, não terminou)."""
    return (l.get("estado") or "") != "Inativo" and (l.get("status") or "") not in FORA


def _contagens(linhas, sem_pauta):
    """Números da turma. Pauta e renovação com as regras das páginas Pauta e Renovações
    (`sem_pauta`: fase do Crisma — não tem pauta nem renovação)."""
    activas = [l for l in linhas if _activa(l)]
    c = {
        "activos": sum(1 for l in activas if (l.get("estado") or "Activo") != "Pendente"),
        "pendentes": sum(1 for l in activas if l.get("estado") == "Pendente"),
        "masculino": sum(1 for l in activas if l.get("sexo") == "Masculino"),
        "feminino": sum(1 for l in activas if l.get("sexo") == "Feminino"),
        "fichas": sum(1 for l in activas if cint(l.get("ficha_de_catecumeno"))),
        "total": len(activas),
        "pauta": None,
        "renovacao": None,
    }
    if not sem_pauta:
        esperados = avaliados = 0
        for l in linhas:
            resultado = l.get("pre_avaliacao") if l.get("pre_avaliacao") in RESULTADOS else ""
            if resultado or _activa(l):
                esperados += 1
                avaliados += 1 if resultado else 0
        c["pauta"] = {"feitos": avaliados, "esperados": esperados}

        esperados = renovados = 0
        for l in linhas:
            if l.get("status") == "Crismado":
                continue
            renovou = l.get("renovacao") in RENOVADO
            if renovou or (_activa(l) and l.get("pre_avaliacao") != "Desistente"):
                esperados += 1
                renovados += 1 if renovou else 0
        c["renovacao"] = {"feitos": renovados, "esperados": esperados}
    return c


def _fases_sem_pauta():
    return set(frappe.get_all("Fase", filters={"fase_de_sacramento": 1, "sacramento": "Crisma"}, pluck="name"))


def _problemas(turma=None):
    """{turma: [{chave, titulo, descricao, rotulo, registos: [{name, texto}]}]} (só uma turma, se indicada)."""
    from portal.catequese.page.qualidade_dados.qualidade_dados import VERIFICACOES, _ignorados, separar

    out = {}
    ignorados = _ignorados()   # o que foi ignorado na Qualidade dos Dados também não aparece aqui
    for chave, (turmas_de, texto) in PROBLEMAS.items():
        v = VERIFICACOES.get(chave)
        if not v:
            continue
        for r in separar(chave, ignorados)[0]:
            for t in turmas_de(r):
                if not t or (turma and t != turma):
                    continue
                grupos = out.setdefault(t, {})
                g = grupos.get(chave)
                if not g:
                    corr = v.get("correccao") or {}
                    g = grupos[chave] = {
                        "chave": chave, "titulo": v["titulo"], "descricao": v["descricao"],
                        "rotulo": corr.get("rotulo") if corr.get("accao") else None, "registos": [],
                    }
                g["registos"].append({"name": r.name, "texto": texto(r)})
    return {t: list(g.values()) for t, g in out.items()}


# ── Lista ─────────────────────────────────────────────────────────────────────

@frappe.whitelist()
def get_lista(ano=None):
    _assert_coordenador()
    ano = ano or ano_actual()
    sem_pauta = _fases_sem_pauta()

    turmas = frappe.get_all("Turma", filters={"ano_lectivo": ano},
                            fields=["name", "fase", "status", "catequista", "catequista_adj", "contacto",
                                    "contacto_adj", "dia", "hora", "local"],
                            order_by="name asc", limit_page_length=0)
    linhas = frappe.db.sql("""
        SELECT tc.parent AS turma, tc.catecumeno, tc.estado, tc.pre_avaliacao, tc.renovacao, tc.sexo,
               tc.ficha_de_catecumeno, tc.encarregado, c.status
        FROM `tabTurma Catecumenos` tc
        JOIN `tabTurma` t ON t.name = tc.parent AND t.ano_lectivo = %s
        LEFT JOIN `tabCatecumeno` c ON c.name = tc.catecumeno
        WHERE tc.parenttype = 'Turma' AND tc.parentfield = 'lista_catecumenos' AND IFNULL(tc.catecumeno, '') != ''
        ORDER BY tc.catecumeno
    """, ano, as_dict=True)
    por_turma = {}
    for l in linhas:
        por_turma.setdefault(l.turma, []).append(l)

    nomes_t = {t.name for t in turmas}
    problemas = {t: sum(len(g["registos"]) for g in gs) for t, gs in _problemas().items() if t in nomes_t}
    ordem = mapa_ordem_fases()

    for t in turmas:
        ls = por_turma.get(t.name, [])
        t.update(_contagens(ls, t.fase in sem_pauta))
        t.problemas = problemas.get(t.name, 0)
        t.ordem = ordem.get(t.fase, ordem_fase(t.fase))
        # para a procura por catecúmeno (ou encarregado) na lista de turmas
        t.nomes = [[l.catecumeno, l.encarregado or ""] for l in ls if _activa(l)]

    turmas.sort(key=lambda t: (t.ordem, t.fase or "", _natural(t.name)))
    return {
        "pendentes": _contar_pendentes(),
        "ano": ano,
        "ano_actual": ano_actual(),
        "anos": frappe.get_all("Ano Lectivo", pluck="name", order_by="name desc"),
        "turmas": turmas,
        # para os diálogos: campos editáveis tal como estão definidos nos DocTypes
        "campos": {"linha": campos_linha(), "turma": campos_turma()},
        # sugestões para o motivo da pauta (Settings + mais usados)
        "motivos": motivos_sugeridos(),
    }


# ── Uma turma ─────────────────────────────────────────────────────────────────

@frappe.whitelist()
def get_turma(nome):
    _assert_coordenador()
    doc = frappe.get_doc("Turma", nome)
    doc.check_permission("read")
    return _turma(doc)


def _turma(doc):
    nomes = [r.catecumeno for r in doc.lista_catecumenos if r.catecumeno]
    info = {c.name: c for c in frappe.get_all(
        "Catecumeno", filters={"name": ["in", nomes or [""]]},
        fields=["name", "status", "turma", "baptismo", "eucaristia", "crisma"], limit_page_length=0)}

    ano_anterior, nao_renovaram = por_renovar_do_ano_anterior(doc.ano_lectivo)
    editaveis_linha = _nomes(campos_linha())
    linhas = []
    for r in doc.lista_catecumenos:
        l = {f: r.get(f) for f in editaveis_linha}
        c = info.get(r.catecumeno) or {}
        l.update({
            "name": r.name, "idx": r.idx, "catecumeno": r.catecumeno, "idade": r.idade, "sexo": r.sexo,
            "data_de_nascimento": r.data_de_nascimento, "transita_automatico": r.get("transita_automatico"),
            "status": c.get("status") or "", "existe": bool(c), "turma_do_registo": c.get("turma") or "",
            "baptismo": c.get("baptismo"), "eucaristia": c.get("eucaristia"), "crisma": c.get("crisma"),
        })
        l["activa"] = _activa(l)
        l["renov_anterior"] = r.catecumeno in nao_renovaram
        linhas.append(l)
    linhas.sort(key=lambda l: (l["catecumeno"] or "").lower())

    fase = frappe.db.get_value("Fase", doc.fase, ["fase_de_sacramento", "sacramento", "fase_seguinte_transita",
                                                  "fase_seguinte_permanece"], as_dict=True) or {}
    sem_pauta = bool(fase.get("fase_de_sacramento") and fase.get("sacramento") == "Crisma")
    apuramento = frappe.db.sql("""
        SELECT ap.name FROM `tabApuramento Turmas Table` apt
        JOIN `tabApuramento de Turmas` ap ON ap.name = apt.parent
        WHERE ap.docstatus = 1 AND apt.incluir = 1 AND apt.turma = %s LIMIT 1""", doc.name)

    return {
        "turma": {f: doc.get(f) for f in _nomes(campos_turma()) | {
            "name", "ano_lectivo", "fase", "status", "catecismo", "dia", "hora", "local", "catequista",
            "catequista_adj", "contacto", "contacto_adj", "observacoes", "modified"}},
        "fase": fase,
        "sem_pauta": sem_pauta,
        "ano_anterior": ano_anterior,
        "apuramento": apuramento[0][0] if apuramento else None,
        "contagens": _contagens(linhas, sem_pauta),
        "linhas": linhas,
        "problemas": _problemas(doc.name).get(doc.name, []),
    }


@frappe.whitelist()
def get_listas(turmas):
    """As listas de nomes para imprimir (uma folha por turma, pela ordem pedida), com catequistas e sala."""
    _assert_coordenador()
    pedidas = frappe.parse_json(turmas) or []
    info = {t.name: t for t in frappe.get_list(
        "Turma", filters={"name": ["in", pedidas or [""]]},
        fields=["name", "fase", "ano_lectivo", "catequista", "catequista_adj", "dia", "hora", "local"], limit_page_length=0)}
    if not info:
        return {"ano_anterior": None, "turmas": []}
    linhas = {}
    for l in frappe.db.sql("""
        SELECT tc.parent AS turma, tc.catecumeno, tc.estado, tc.idade, tc.encarregado, tc.contacto, c.status
        FROM `tabTurma Catecumenos` tc LEFT JOIN `tabCatecumeno` c ON c.name = tc.catecumeno
        WHERE tc.parenttype = 'Turma' AND tc.parentfield = 'lista_catecumenos' AND IFNULL(tc.catecumeno, '') != ''
          AND tc.parent IN %s
        ORDER BY tc.catecumeno
    """, (tuple(info),), as_dict=True):
        if _activa(l):
            linhas.setdefault(l.turma, []).append(l)
    anteriores = {a: por_renovar_do_ano_anterior(a) for a in {t.ano_lectivo for t in info.values()}}
    out = []
    for nome in pedidas:
        t = info.get(nome)
        if not t or not linhas.get(nome):
            continue
        ano_anterior, nao_renovaram = anteriores[t.ano_lectivo]
        out.append(dict(t, ano_anterior=ano_anterior, catecumenos=[{
            "nome": l.catecumeno, "idade": l.idade, "encarregado": l.encarregado or "", "contacto": l.contacto or "",
            "renov_anterior": l.catecumeno in nao_renovaram,
        } for l in linhas[nome]]))
    return {"turmas": out}


@frappe.whitelist()
def guardar_linhas(turma, alteracoes):
    """alteracoes: {nome_da_linha: {campo: valor}}. Grava a turma inteira (mesmas regras do formulário)."""
    _assert_coordenador()
    alteracoes = frappe.parse_json(alteracoes) or {}
    doc = frappe.get_doc("Turma", turma)
    doc.check_permission("write")
    linhas = {r.name: r for r in doc.lista_catecumenos}
    editaveis = _nomes(campos_linha())
    for nome, valores in alteracoes.items():
        r = linhas.get(nome)
        if not r:
            frappe.throw(_("A lista da turma mudou entretanto. Recarregue a página."))
        for campo, valor in (valores or {}).items():
            if campo in editaveis:
                r.set(campo, valor)
        if (valores or {}).get("pre_avaliacao") == "Transita":
            r.estado = "Activo"   # como no formulário: quem transita está activo
    doc.save()
    return _turma(doc)


def _catequistas(doc):
    a, b = doc.get("catequista"), doc.get("catequista_adj")
    doc.catequistas = f"{a} & {b}" if a and b else (a or b or "")


@frappe.whitelist()
def guardar_turma(turma, valores):
    _assert_coordenador()
    valores = frappe.parse_json(valores) or {}
    doc = frappe.get_doc("Turma", turma)
    doc.check_permission("write")
    for campo in _nomes(campos_turma()) | {"status"}:   # o estado tem o seu campo no diálogo (com aviso)
        if campo in valores:
            doc.set(campo, valores.get(campo))
    _catequistas(doc)
    doc.save()
    return _turma(doc)


@frappe.whitelist()
def criar_turma(valores):
    _assert_coordenador()
    valores = frappe.parse_json(valores) or {}
    if not valores.get("ano_lectivo") or not valores.get("fase"):
        frappe.throw(_("Indique o ano e a fase."))
    doc = frappe.new_doc("Turma")
    doc.ano_lectivo = valores["ano_lectivo"]
    doc.fase = valores["fase"]
    for campo in _nomes(campos_turma()):
        if valores.get(campo) not in (None, ""):
            doc.set(campo, valores[campo])
    doc.status = "Activo"
    _catequistas(doc)
    doc.insert()
    return doc.name


# ── Movimentos ────────────────────────────────────────────────────────────────

@frappe.whitelist()
def adicionar(turma, catecumenos):
    """Acrescenta catecúmenos sem turma activa (os outros mudam pela Troca de Turma / Mover)."""
    _assert_coordenador()
    _adicionar(turma, [c for c in (frappe.parse_json(catecumenos) or []) if c])
    return _turma(frappe.get_doc("Turma", turma))


def _adicionar(turma, catecumenos):
    doc = frappe.get_doc("Turma", turma)
    doc.check_permission("write")
    if doc.status != "Activo":
        frappe.throw(_("A turma está encerrada."))

    ja = {r.catecumeno for r in doc.lista_catecumenos}
    docs, recusados = [], []
    for nome in catecumenos:
        if nome in ja:
            continue
        status = frappe.db.get_value("Catecumeno", nome, "status")
        outra = turma_activa_de(nome, excepto=turma)
        if status not in ("Activo", "Pendente") or outra:
            recusados.append(f"{nome} ({outra or status or _('não existe')})")
            continue
        docs.append(frappe.get_doc("Catecumeno", nome))
    if recusados:
        frappe.throw(_("Estes já têm turma activa ou não estão activos: {0}. Para mudar de turma use "
                       "\"Mover\" na turma onde estão.").format(", ".join(recusados)))
    if docs:
        adicionar_a_turma(turma, docs)
        for c in docs:
            frappe.db.set_value("Catecumeno", c.name, {"turma": doc.name, "fase": doc.fase, "status": "Activo"})
    return len(docs)


# ── À espera de turma (substitui a Alocação em Massa) ─────────────────────────

def _ocupacao(turmas):
    """Catecúmenos que contam em cada turma (como o "total" da lista: não saíram nem terminaram)."""
    if not turmas:
        return {}
    return dict(frappe.db.sql("""
        SELECT tc.parent, COUNT(*) FROM `tabTurma Catecumenos` tc
        LEFT JOIN `tabCatecumeno` c ON c.name = tc.catecumeno
        WHERE tc.parenttype = 'Turma' AND tc.parent IN %(turmas)s AND IFNULL(tc.catecumeno, '') != ''
          AND IFNULL(tc.estado, '') != 'Inativo' AND IFNULL(c.status, '') NOT IN %(fora)s
        GROUP BY tc.parent""", {"turmas": tuple(turmas), "fora": FORA}))


_SEM_TURMA = """
    FROM `tabCatecumeno` c
    LEFT JOIN `tabTurma` t ON t.name = c.turma
    WHERE c.status IN ('Activo', 'Pendente')
      AND (IFNULL(c.turma, '') = '' OR IFNULL(t.status, '') != 'Activo')"""


def _contar_pendentes():
    return frappe.db.sql("SELECT COUNT(*)" + _SEM_TURMA)[0][0]


@frappe.whitelist()
def get_pendentes(ano=None):
    """Quem está à espera de turma — Activo/Pendente sem turma, ou preso numa turma encerrada —
    e a turma sugerida para cada um: a turma activa da sua fase, no ano escolhido, com menos
    catecúmenos (contando as sugestões anteriores), como a Alocação em Massa."""
    _assert_coordenador()
    ano = ano or ano_actual()
    minimo, ideal, maximo = (cint(x) for x in tamanhos_turma())

    pendentes = frappe.db.sql("""
        SELECT c.name, c.fase, c.idade, c.sexo, c.encarregado, c.contacto, c.status, c.creation, c.observacoes,
               IF(IFNULL(c.turma, '') = '', NULL, c.turma) AS turma_encerrada""" + _SEM_TURMA + """
        ORDER BY c.idade, c.name""", as_dict=True)

    turmas = frappe.get_all("Turma", filters={"ano_lectivo": ano, "status": "Activo"},
                            fields=["name", "fase", "catequista", "catequista_adj", "dia", "hora", "local"],
                            order_by="name asc", limit_page_length=0)
    ordem = mapa_ordem_fases()
    turmas.sort(key=lambda t: (ordem.get(t.fase, ordem_fase(t.fase)), _natural(t.name)))
    ocupacao = _ocupacao([t.name for t in turmas])
    carga = {t.name: ocupacao.get(t.name, 0) for t in turmas}
    por_fase = {}
    for t in turmas:
        t.total = carga[t.name]
        por_fase.setdefault(t.fase, []).append(t.name)

    for p in pendentes:
        p.observacoes = strip_html(p.observacoes or "").strip()
        opcoes = por_fase.get(p.fase) or []
        p.sugestao = min(opcoes, key=lambda n: (carga[n], n)) if opcoes else None
        if p.sugestao:
            carga[p.sugestao] += 1
            p.cheia = bool(maximo and carga[p.sugestao] > maximo)

    fases = ordenar_fases({p.fase or "" for p in pendentes})
    return {
        "ano": ano,
        "pendentes": pendentes,
        "fases": fases,
        "turmas": turmas,
        "tamanhos": {"minimo": minimo, "ideal": ideal, "maximo": maximo},
    }


ESTADOS_PENDENTES = ("Activo", "Pendente", "Inactivo", "Transferido")


@frappe.whitelist()
def mudar_estado(catecumenos, estado, observacao=None):
    """Muda o estado de quem está à espera de turma (ex.: desistiu → Inactivo; falta documentação →
    Pendente). A observação fica no início das Observações do catecúmeno, com a data e a mudança,
    e também na linha do tempo do registo. Tudo ou nada."""
    _assert_coordenador()
    nomes = [n for n in (frappe.parse_json(catecumenos) or []) if n]
    if not nomes:
        frappe.throw(_("Escolha pelo menos um catecúmeno."))
    if estado not in ESTADOS_PENDENTES:
        frappe.throw(_("Estado inválido: {0}").format(estado))
    observacao = (observacao or "").strip()
    if estado in ("Inactivo", "Transferido") and not observacao:
        frappe.throw(_("Escreva o motivo (fica nas observações do catecúmeno)."))

    for nome in nomes:
        doc = frappe.get_doc("Catecumeno", nome)
        doc.check_permission("write")
        antes = doc.status
        nota = "[{0}] {1}".format(formatdate(nowdate()), _("Estado: {0} → {1}").format(antes, estado)
                                   if antes != estado else _("Observação"))
        if observacao:
            nota += ". " + observacao
        doc.status = estado
        doc.observacoes = f"{nota}\n\n{doc.observacoes}" if doc.observacoes else nota
        doc.flags.ignore_mandatory = True   # registos antigos com campos em falta não devem impedir isto
        doc.save()
        doc.add_comment("Comment", nota)
    return {"feitos": len(nomes), "estado": estado}


@frappe.whitelist()
def alocar(alocacoes):
    """alocacoes: {catecumeno: turma}. Tudo ou nada: se algum não puder, nenhum é alocado."""
    _assert_coordenador()
    por_turma = {}
    for c, t in (frappe.parse_json(alocacoes) or {}).items():
        if c and t:
            por_turma.setdefault(t, []).append(c)
    if not por_turma:
        frappe.throw(_("Escolha a turma de pelo menos um catecúmeno."))
    feitos = sum(_adicionar(t, nomes) for t, nomes in por_turma.items())
    return {"alocados": feitos, "turmas": list(por_turma)}


@frappe.whitelist()
def mover(turma, catecumenos, nova_turma):
    _assert_coordenador()
    frappe.get_doc("Turma", turma).check_permission("write")
    destino = frappe.get_doc("Turma", nova_turma)
    destino.check_permission("write")
    if destino.status != "Activo":
        frappe.throw(_("A turma de destino está encerrada."))
    r = mover_catecumenos_em_massa(catecumenos, turma, nova_turma)
    return {"resultado": r, "turma": _turma(frappe.get_doc("Turma", turma))}


@frappe.whitelist()
def saiu(turma, linhas, como, motivo=None):
    """Catecúmenos que saem da turma:
    - Desistente: pauta Desistente, Inativo na lista e catecúmeno Inactivo (como no apuramento);
    - Transferido: mudou de paróquia — Inativo na lista e catecúmeno Transferido;
    - Engano: não devia estar na lista — a linha sai e o catecúmeno fica à espera de turma (Pendente)."""
    _assert_coordenador()
    if como not in ("Desistente", "Transferido", "Engano"):
        frappe.throw(_("Escolha como saiu."))
    linhas = set(frappe.parse_json(linhas) or [])
    doc = frappe.get_doc("Turma", turma)
    doc.check_permission("write")

    afectados = []
    ficam = []
    for r in doc.lista_catecumenos:
        if r.name not in linhas:
            ficam.append(r)
            continue
        afectados.append(r.catecumeno)
        if como == "Engano":
            continue   # a linha sai da lista
        ficam.append(r)
        r.estado = "Inativo"
        if como == "Desistente":
            r.pre_avaliacao = "Desistente"
            r.motivo_desistencia = motivo or r.motivo_desistencia
        elif motivo:
            r.observacoes = ((r.observacoes + "\n") if r.observacoes else "") + _("Transferido: {0}").format(motivo)
    doc.lista_catecumenos = ficam
    for i, r in enumerate(doc.lista_catecumenos, 1):
        r.idx = i
    doc.save()

    for nome in afectados:
        if not nome or not frappe.db.exists("Catecumeno", nome):
            continue
        if como == "Engano":
            if frappe.db.get_value("Catecumeno", nome, "turma") == doc.name:
                frappe.db.set_value("Catecumeno", nome, {"turma": None, "status": "Pendente"})
        else:
            frappe.db.set_value("Catecumeno", nome, "status", "Inactivo" if como == "Desistente" else "Transferido")
    return _turma(doc)
