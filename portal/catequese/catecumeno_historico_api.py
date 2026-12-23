"""
Histórico do Catecúmeno (separador Histórico do formulário): um bloco por ano lectivo, do mais
recente para o mais antigo, com o que aconteceu nele e, nos anos passados, a turma em que esteve.
A turma actual não entra: é o presente, e já está no cartão de resumo do formulário.

Devolve só dados (sem HTML): quem desenha é cq_historico_catecumeno, em catecumeno.js.

As linhas da lista da turma não têm data própria: o Frappe dá-lhes a data de criação da TURMA.
Por isso a turma é o cabeçalho do ano e não um acontecimento com data.
"""

import frappe
from frappe import _
from frappe.utils import cint, strip_html

from portal.catequese.catecumeno_reactivar import PREFIXOS_HISTORICO
from portal.catequese.renovacao import RENOVADO

# sacramento → (campo no Catecúmeno, campo da data, artigo, ícone)
SACRAMENTOS = {
    "Baptismo": ("baptismo", "data_do_baptismo", "o", "💧"),
    "Eucaristia": ("eucaristia", "data_da_eucaristia", "a", "🍞"),
    "Crisma": ("crisma", "data_do_crisma", "o", "🔥"),
}


def _dia(valor):
    return str(valor)[:10] if valor else ""


def _evento(tipo, icone, titulo, data=None, ano=None, detalhe="", nota="", link=None):
    """`ano`: ano lectivo a que pertence (por omissão, o da data). `link`: (doctype, name)."""
    data = _dia(data)
    return {"tipo": tipo, "icone": icone, "titulo": titulo, "data": data, "ano": str(ano or data[:4] or ""),
            "detalhe": detalhe or "", "nota": (nota or "").strip(), "link": list(link) if link else None}


@frappe.whitelist()
def get_historico_catecumeno(catecumeno):
    if not catecumeno:
        frappe.throw(_("Catecúmeno não especificado"))
    if not frappe.db.exists("Catecumeno", catecumeno):
        frappe.throw(_("Catecúmeno não encontrado"))
    cat = frappe.get_doc("Catecumeno", catecumeno)
    cat.check_permission("read")

    apuramentos = _apuramentos(cat)
    turmas = _turmas(cat, {a.turma_nome for a in apuramentos})
    inscricoes = _inscricoes(cat)
    eventos = (inscricoes + _trocas(cat) + _transferencias(cat) + _regressos(cat) + _sacramentos(cat)
               + [_evento_apuramento(a, turmas) for a in apuramentos])

    anos = {}
    for t in turmas:
        if t["actual"]:
            continue
        anos.setdefault(t["ano"], {"turmas": [], "eventos": []})["turmas"].append(t)
    for e in eventos:
        anos.setdefault(e["ano"], {"turmas": [], "eventos": []})["eventos"].append(e)
    for a in anos.values():
        a["eventos"].sort(key=lambda e: e["data"], reverse=True)

    return {
        "anos": [dict(anos[a], ano=a) for a in sorted(anos, reverse=True)],   # sem ano ("") no fim
        "eventos": eventos,
        # sem inscrição, a data do registo é só a de quando foi escrito no sistema
        "registado_em": "" if inscricoes else _dia(cat.creation),
    }


def _turmas(cat, apuradas):
    """As turmas em cuja lista está (e a do registo, mesmo que a lista não o tenha)."""
    campos = "t.name AS turma, t.fase, t.ano_lectivo, t.catequistas"
    linhas = frappe.db.sql(f"""
        SELECT {campos}, tc.estado, tc.pre_avaliacao, tc.motivo_permanencia, tc.motivo_desistencia,
               tc.nr_de_faltas, tc.renovacao, tc.ficha_de_catecumeno, tc.transita_automatico, tc.observacoes
        FROM `tabTurma Catecumenos` tc JOIN `tabTurma` t ON t.name = tc.parent
        WHERE tc.parenttype = 'Turma' AND tc.catecumeno = %s""", cat.name, as_dict=True)
    if cat.turma and cat.turma not in {l.turma for l in linhas}:
        linhas += frappe.db.sql(f"SELECT {campos} FROM `tabTurma` t WHERE t.name = %s", cat.turma, as_dict=True)

    out = []
    for l in linhas:
        motivo = {"Permanece": l.motivo_permanencia, "Desistente": l.motivo_desistencia}.get(l.pre_avaliacao)
        out.append({
            "ano": str(l.ano_lectivo or ""),
            "turma": l.turma,
            "fase": l.fase or "",
            "actual": l.turma == cat.turma and cat.status in ("Activo", "Pendente"),
            "catequistas": l.catequistas or "",
            "estado": l.estado if l.estado and l.estado != "Activo" else "",
            # depois do apuramento o resultado já aparece como acontecimento do ano
            "pauta": "" if l.turma in apuradas else (l.pre_avaliacao or ""),
            "avaliacao": l.pre_avaliacao or "",
            "motivo": (motivo or "").strip(),
            "faltas": cint(l.nr_de_faltas),
            # a um desistente não se pede renovação: só se mostra se a fez
            "renovacao": l.renovacao if l.renovacao in RENOVADO or (
                l.renovacao == "Não" and l.pre_avaliacao != "Desistente") else "",
            "ficha": cint(l.ficha_de_catecumeno),
            "desceu": cint(l.transita_automatico),
            "observacoes": (l.observacoes or "").strip(),
        })
    return out


def _inscricoes(cat):
    # o name da Inscrição é uma série (INS-0001): procura-se pelo nome completo
    out = []
    for i in frappe.get_all("Inscricao", filters={"nome_completo": cat.name, "docstatus": ["!=", 2]},
                            fields=["name", "creation", "data", "ano_lectivo", "fase", "turma", "transferencia",
                                    "paroquia_que_frequentava"], limit_page_length=0):
        partes = [i.fase, i.turma or _("sem turma (pré-inscrição)")]
        if i.transferencia and i.paroquia_que_frequentava:
            partes.append(_("veio de {0}").format(i.paroquia_que_frequentava))
        out.append(_evento("inscricao", "📝", _("Inscreveu-se na catequese"), i.data or i.creation, i.ano_lectivo,
                           " · ".join(p for p in partes if p), link=("Inscricao", i.name)))
    return out


def _trocas(cat):
    return [_evento("troca", "🔄", _("Mudou de turma"), t.data_da_troca or t.creation, t.ano_lectivo,
                    f"{t.turma_actual or '—'} → {t.nova_turma or '—'}", t.motivo, ("Troca de Turma", t.name))
            for t in frappe.db.sql("""
                SELECT tt.name, tt.creation, tt.data_da_troca, tt.turma_actual, tt.nova_turma, tt.motivo,
                       tn.ano_lectivo
                FROM `tabTroca de Turma` tt LEFT JOIN `tabTurma` tn ON tn.name = tt.nova_turma
                WHERE tt.catecumeno = %s AND tt.docstatus = 1""", cat.name, as_dict=True)]


def _transferencias(cat):
    out = []
    for t in frappe.get_all("Transferencia de Catecumeno", filters={"catecumeno": cat.name, "docstatus": 1},
                            fields=["name", "creation", "data", "turma", "nova_paroquia", "arquidiocese"],
                            limit_page_length=0):
        destino = ", ".join(x for x in (t.nova_paroquia, t.arquidiocese) if x)
        out.append(_evento("transferencia", "✈️", _("Transferido para outra paróquia"), t.data or t.creation,
                           detalhe=destino, nota=_("Saiu da turma {0}").format(t.turma) if t.turma else "",
                           link=("Transferencia de Catecumeno", t.name)))
    return out


def _regressos(cat):
    """Readmissões, reactivações e transferências anuladas (comentários "Info" no Catecúmeno)."""
    out = []
    for r in frappe.get_all("Comment", filters={"reference_doctype": "Catecumeno", "reference_name": cat.name,
                                                "comment_type": "Info"},
                            or_filters=[["content", "like", f"{p}%"] for p in PREFIXOS_HISTORICO],
                            fields=["creation", "content"], limit_page_length=0):
        texto = strip_html(r.content or "")
        titulo = next((p for p in PREFIXOS_HISTORICO if texto.startswith(p)), texto)
        out.append(_evento("regresso", "↩️", titulo, r.creation, detalhe=texto[len(titulo):].strip(" .:-")))
    return out


def _sacramentos(cat):
    """Sacramentos recebidos, preparações em curso e sacramentos que não recebeu (com o motivo)."""
    preparacoes = frappe.db.sql("""
        SELECT ps.name, ps.sacramento, ps.ano_lectivo, ps.docstatus, ps.data_do_sacramento, cst.date, cst.situacao,
               cst.motivo_nao_recebe, cst.detalhe_situacao, cst.sacerdote
        FROM `tabCandidatos ao Sacramento Table` cst JOIN `tabPreparacao do Sacramento` ps ON ps.name = cst.parent
        WHERE cst.parenttype = 'Preparacao do Sacramento' AND cst.catecumeno = %s AND ps.docstatus < 2
        ORDER BY ps.ano_lectivo""", cat.name, as_dict=True)
    registos = frappe.get_all("Sacramento Nao Recebido", filters={"catecumeno": cat.name},
                              fields=["sacramento", "ano_lectivo", "motivo", "decisao", "nota", "data_decisao",
                                      "preparacao"], limit_page_length=0)
    out, falhados = [], set()

    for p in preparacoes:
        campo, _data, artigo, _icone = SACRAMENTOS.get(p.sacramento, (None, None, "o", "⛪"))
        link = ("Preparacao do Sacramento", p.name)
        data = p.date or p.data_do_sacramento
        if p.situacao == "Não vai receber":
            falhados.add((p.sacramento, str(p.ano_lectivo or "")))
            out.append(_evento("nao_recebeu", "⛔", _("Não recebeu {0} {1}").format(artigo, p.sacramento)
                               if p.docstatus == 1 else _("Não vai receber {0} {1}").format(artigo, p.sacramento),
                               data, p.ano_lectivo, p.motivo_nao_recebe, p.detalhe_situacao, link))
        elif campo and cat.get(campo):
            continue   # já recebeu: aparece como sacramento recebido
        else:
            out.append(_evento("preparacao", "⛪", _("Em preparação para {0} {1}").format(artigo, p.sacramento)
                               if p.docstatus == 0 else _("Na preparação para {0} {1}, sem o sacramento marcado").format(
                                   artigo, p.sacramento),
                               data, p.ano_lectivo, link=link))

    for r in registos:
        if (r.sacramento, str(r.ano_lectivo or "")) in falhados:
            continue
        artigo = SACRAMENTOS.get(r.sacramento, (None, None, "o"))[2]
        out.append(_evento("nao_recebeu", "⛔", _("Não recebeu {0} {1}").format(artigo, r.sacramento), r.data_decisao,
                           r.ano_lectivo, " · ".join(x for x in (r.motivo, r.decisao) if x), r.nota,
                           ("Preparacao do Sacramento", r.preparacao) if r.preparacao else None))

    for nome, (campo, campo_data, artigo, icone) in SACRAMENTOS.items():
        if not cat.get(campo):
            continue
        data = cat.get(campo_data)
        prep = next((p for p in preparacoes if p.sacramento == nome and p.situacao != "Não vai receber"
                     and data and _dia(p.date or p.data_do_sacramento) == _dia(data)), None)
        out.append(_evento("sacramento", icone, _("Recebeu {0} {1}").format(artigo, nome), data,
                           detalhe="" if data else _("data não registada"),
                           nota=_("Sacerdote: {0}").format(prep.sacerdote) if prep and prep.sacerdote else "",
                           link=("Preparacao do Sacramento", prep.name) if prep else None))
    return out


def _apuramentos(cat):
    """Só os submetidos: um rascunho ainda não aconteceu e um cancelado foi desfeito."""
    return frappe.db.sql("""
        SELECT ap.name, ap.creation, ap.ano_lectivo_actual, ap.ano_lectivo_seguinte, ap.fase_actual,
               ap.fase_seguinte, ap.fase_seguinte_permanece, ai.resultado, ai.motivo, ai.turma_nome
        FROM `tabApuramento Item` ai JOIN `tabApuramento de Turmas` ap ON ap.name = ai.parent
        WHERE ai.catecumeno = %s AND ap.docstatus = 1""", cat.name, as_dict=True)


def _evento_apuramento(a, turmas):
    """O resultado pertence ao ano que terminou, mesmo que o apuramento seja feito já no ano seguinte."""
    seguinte = str(a.ano_lectivo_seguinte or "")
    # sem o sacramento da fase vai para outra fase, seja qual for a pauta (ver descer_fase.py)
    desceu = next((t for t in turmas if t["ano"] == seguinte and t["desceu"]), None)
    if a.resultado == "Desistente":
        titulo, icone, detalhe = _("Desistiu"), "⏹️", _("ficou inactivo no fim do ano")
    elif desceu:
        titulo, icone = _("Passou para {0}").format(desceu["fase"]), "↪️"
        detalhe = _("por não ter recebido o sacramento")
    elif a.resultado == "Transita":
        titulo, icone = _("Transitou para {0}").format(a.fase_seguinte or "—"), "✅"
        detalhe = _("para o ano {0}").format(seguinte)
    else:
        titulo, icone = _("Permaneceu em {0}").format(a.fase_seguinte_permanece or a.fase_actual), "🔁"
        detalhe = _("continua em {0}").format(seguinte)
    # apuramentos antigos não guardavam o motivo: vai-se buscar à turma, se a pauta ainda for a mesma
    motivo = a.motivo or next((t["motivo"] for t in turmas
                               if t["turma"] == a.turma_nome and t["avaliacao"] == a.resultado), "")
    e = _evento("apuramento", icone, titulo, a.creation, a.ano_lectivo_actual, detalhe,
                _("Motivo: {0}").format(motivo) if motivo else "", ("Apuramento de Turmas", a.name))
    e["pauta"] = a.resultado or ""
    return e
