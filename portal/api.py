"""
Portal Público de Catequese — API
Todos os endpoints são públicos (allow_guest=True) e não expõem dados sensíveis.
"""

import frappe
from frappe import _
from frappe.utils import cint, flt
from datetime import date, timedelta


@frappe.whitelist(allow_guest=True)
def get_turmas_publicas():
    """Lista de turmas activas com contagem de catecúmenos."""
    turmas = frappe.db.sql("""
        SELECT
            t.name,
            t.fase,
            t.ano_lectivo,
            t.local,
            t.dia,
            t.hora,
            t.catequista,
            t.catequista_adj,
            COUNT(tc.name) AS total_catecumenos
        FROM `tabTurma` t
        LEFT JOIN `tabTurma Catecumenos` tc ON tc.parent = t.name
            AND tc.parentfield = 'lista_catecumenos'
        WHERE t.status = 'Activo'
        GROUP BY t.name
        ORDER BY t.fase ASC, t.name ASC
    """, as_dict=True)
    return turmas


@frappe.whitelist(allow_guest=True)
def get_turma_detalhe(turma_nome):
    """Detalhe de uma turma: info + lista de catecúmenos (só nomes)."""
    turma = frappe.db.get_value(
        "Turma", turma_nome,
        ["name", "fase", "ano_lectivo", "local", "dia", "hora",
         "catequista", "catequista_adj", "status"],
        as_dict=True,
    )

    if not turma or turma.status != "Activo":
        frappe.throw(_("Turma não encontrada"))

    catecumenos = frappe.db.sql("""
        SELECT tc.catecumeno
        FROM `tabTurma Catecumenos` tc
        WHERE tc.parent = %s
          AND tc.parentfield = 'lista_catecumenos'
        ORDER BY tc.catecumeno ASC
    """, (turma_nome,), as_dict=True)

    turma["catecumenos"] = catecumenos
    turma["total_catecumenos"] = len(catecumenos)
    return turma


@frappe.whitelist(allow_guest=True)
def pesquisar(query):
    """Pesquisa global por nome de catecúmeno ou catequista."""
    if not query or len(query.strip()) < 2:
        return {"catecumenos": [], "catequistas": []}

    q = f"%{query.strip()}%"

    catecumenos = frappe.db.sql("""
        SELECT
            c.name,
            c.fase,
            c.turma,
            c.sexo,
            c.status,
            c.encarregado,
            t.local,
            t.dia,
            t.hora,
            t.catequista,
            t.catequista_adj,
            NULL AS found_via
        FROM `tabCatecumeno` c
        LEFT JOIN `tabTurma` t ON c.turma = t.name
        WHERE c.name LIKE %s
        ORDER BY c.name ASC
        LIMIT 20
    """, (q,), as_dict=True)

    # Search by encarregado name (field may vary — graceful fallback)
    try:
        enc = frappe.db.sql("""
            SELECT
                c.name,
                c.fase,
                c.turma,
                c.sexo,
                c.status,
                c.encarregado,
                t.local,
                t.dia,
                t.hora,
                t.catequista,
                t.catequista_adj,
                'encarregado' AS found_via
            FROM `tabCatecumeno` c
            LEFT JOIN `tabTurma` t ON c.turma = t.name
            WHERE c.encarregado LIKE %s
            ORDER BY c.name ASC
            LIMIT 10
        """, (q,), as_dict=True)
        # Avoid duplicates
        existing = {r.name for r in catecumenos}
        catecumenos += [r for r in enc if r.name not in existing]
    except Exception:
        pass

    catequistas = frappe.db.sql("""
        SELECT DISTINCT
            t.catequista,
            t.catequista_adj,
            t.name  AS turma,
            t.fase,
            t.local,
            t.dia,
            t.hora,
            t.status
        FROM `tabTurma` t
        WHERE (t.catequista LIKE %s OR t.catequista_adj LIKE %s)
        ORDER BY t.catequista ASC
        LIMIT 10
    """, (q, q), as_dict=True)

    return {"catecumenos": catecumenos, "catequistas": catequistas}


@frappe.whitelist(allow_guest=True)
def get_catecumeno_publico(catecumeno_nome):
    """Ficha pública de catecúmeno — sem dados sensíveis."""
    cat = frappe.db.get_value(
        "Catecumeno", catecumeno_nome,
        ["name", "fase", "turma", "sexo", "status", "encarregado"],
        as_dict=True,
    )

    if not cat:
        frappe.throw(_("Catecúmeno não encontrado"))

    turma_info = None
    if cat.turma:
        turma_info = frappe.db.get_value(
            "Turma", cat.turma,
            ["name", "fase", "local", "dia", "hora",
             "catequista", "catequista_adj", "ano_lectivo"],
            as_dict=True,
        )

    return {"catecumeno": cat, "turma": turma_info}


@frappe.whitelist(allow_guest=True)
def get_catecumenos_aniversariantes(tipo="hoje"):
    """Aniversariantes hoje ou esta semana. Não expõe data de nascimento exacta.
    Nada, se os aniversários estiverem desligados em Catequese Settings → Portal Público."""
    from portal.portal_publico import aniversarios_publicos

    if not aniversarios_publicos():
        return []

    today = date.today()

    if tipo == "hoje":
        condition = "MONTH(c.data_de_nascimento) = %s AND DAY(c.data_de_nascimento) = %s"
        params = (today.month, today.day)
    else:
        # Week runs Sunday–Saturday; today.weekday(): Mon=0 … Sun=6
        days_since_sunday = (today.weekday() + 1) % 7
        week_start = today - timedelta(days=days_since_sunday)
        week_end = week_start + timedelta(days=6)
        if week_start.month == week_end.month:
            condition = """
                MONTH(c.data_de_nascimento) = %s
                AND DAY(c.data_de_nascimento) BETWEEN %s AND %s
            """
            params = (week_start.month, week_start.day, week_end.day)
        else:
            condition = """
                (MONTH(c.data_de_nascimento) = %s AND DAY(c.data_de_nascimento) >= %s)
                OR (MONTH(c.data_de_nascimento) = %s AND DAY(c.data_de_nascimento) <= %s)
            """
            params = (week_start.month, week_start.day, week_end.month, week_end.day)

    aniversariantes = frappe.db.sql(f"""
        SELECT
            c.name,
            c.fase,
            c.turma,
            t.local,
            t.catequista,
            YEAR(CURDATE()) - YEAR(c.data_de_nascimento) AS idade,
            YEAR(CURDATE()) - YEAR(c.data_de_nascimento) + 1 AS idade_nova,
            DATE_FORMAT(c.data_de_nascimento, '%%m-%%d') AS data_aniversario
        FROM `tabCatecumeno` c
        LEFT JOIN `tabTurma` t ON c.turma = t.name
        WHERE c.data_de_nascimento IS NOT NULL
          AND c.status = 'Activo'
          AND {condition}
        ORDER BY MONTH(c.data_de_nascimento), DAY(c.data_de_nascimento), c.name
    """, params, as_dict=True)

    return aniversariantes


@frappe.whitelist(allow_guest=True)
def get_estatisticas_publicas():
    """Estatísticas gerais para o dashboard público."""
    total_catecumenos = frappe.db.count("Catecumeno", {"status": "Activo"})
    total_turmas = frappe.db.count("Turma", {"status": "Activo"})

    try:
        total_catequistas = frappe.db.count("Catequista")
    except Exception:
        total_catequistas = 0

    fases = frappe.db.sql("""
        SELECT fase, COUNT(*) AS total
        FROM `tabCatecumeno`
        WHERE fase IS NOT NULL AND fase != ''
          AND status = 'Activo'
        GROUP BY fase
        ORDER BY fase ASC
    """, as_dict=True)

    return {
        "total_catecumenos": total_catecumenos,
        "total_turmas": total_turmas,
        "total_catequistas": total_catequistas,
        "por_fase": fases,
    }


# ─── Preparação do Sacramento ────────────────────────────────────────────────

@frappe.whitelist(allow_guest=True)
def get_preparacoes_sacramento():
    """Lista todas as Preparações do Sacramento com contagem de candidatos."""
    preparacoes = frappe.db.sql("""
        SELECT
            p.name,
            p.sacramento,
            p.ano_lectivo,
            p.data_do_sacramento,
            COUNT(c.name) AS total_candidatos
        FROM `tabPreparacao do Sacramento` p
        LEFT JOIN `tabCandidatos ao Sacramento Table` c
            ON c.parent = p.name
           AND c.parentfield = 'candidatos_sacramento_table'
           AND IFNULL(c.situacao, '') != 'Não vai receber'
        GROUP BY p.name
        ORDER BY p.data_do_sacramento DESC, p.name ASC
    """, as_dict=True)
    return preparacoes


LINK_INVALIDO = _("Este link expirou ou não é válido. Peça um novo link à coordenação da catequese.")


def _acesso_preparacao(nome, token, editar=False):
    """
    Acesso às preparações pelo link partilhado com os encarregados.
    Devolve True se pode editar. Coordenadores autenticados acedem sem link.
    """
    import secrets
    from frappe.utils import get_datetime, now_datetime

    if frappe.session.user != "Guest":
        roles = set(frappe.get_roles())
        if roles & {"System Manager", "Coordenador Catequese"}:
            return True

    link = frappe.db.get_value(
        "Preparacao do Sacramento", nome,
        ["link_token", "link_expira_em", "link_permite_editar"], as_dict=True,
    )
    if (
        not link or not link.link_token or not token
        or not secrets.compare_digest(str(link.link_token), str(token))
        or not link.link_expira_em or get_datetime(link.link_expira_em) <= now_datetime()
    ):
        frappe.throw(LINK_INVALIDO, frappe.PermissionError)
    if editar and not link.link_permite_editar:
        frappe.throw(_("Este link é só de consulta."), frappe.PermissionError)
    return bool(link.link_permite_editar)


@frappe.whitelist(allow_guest=True)
def get_preparacao_sacramento(nome, t=None):
    """Detalhe de uma Preparação do Sacramento com candidatos (só com link válido)."""
    pode_editar = _acesso_preparacao(nome, t)
    preparacao = frappe.db.get_value(
        "Preparacao do Sacramento",
        nome,
        ["name", "sacramento", "ano_lectivo", "data_do_sacramento",
         "documentos_exigidos", "valor_ofertorio", "valor_cracha", "observacoes"],
        as_dict=True,
    )

    if not preparacao:
        frappe.throw(_("Preparação do Sacramento não encontrada"))

    candidatos = frappe.db.sql("""
        SELECT
            c.name,
            IFNULL(c.catecumeno, c.nome_completo) AS catecumeno,
            c.turma,
            c.fase,
            c.sexo,
            c.idade,
            c.data_de_nascimento,
            c.date,
            c.dia,
            c.sacerdote,
            c.encarregado,
            c.contacto_encarregado,
            c.padrinhos,
            c.contacto_padrinhos,
            c.ficha,
            c.documentos_padrinhos,
            c.valor_ofertorio,
            c.valor_cracha,
            c.valor_accao_gracas,
            c.valor_fotos,
            c.obs,
            c.enc_obs
        FROM `tabCandidatos ao Sacramento Table` c
        WHERE c.parent = %s
          AND c.parentfield = 'candidatos_sacramento_table'
          AND IFNULL(c.situacao, '') != 'Não vai receber'
        ORDER BY IFNULL(c.catecumeno, c.nome_completo) ASC
    """, (nome,), as_dict=True)

    preparacao["candidatos"] = candidatos
    preparacao["pode_editar"] = pode_editar
    preparacao["link_expira_em"] = frappe.db.get_value("Preparacao do Sacramento", nome, "link_expira_em")
    return preparacao


@frappe.whitelist(allow_guest=True)
def atualizar_candidato_sacramento(
    preparacao_nome, row_name,
    encarregado=None, contacto_encarregado=None,
    padrinhos=None, contacto_padrinhos=None,
    idade=None, data_de_nascimento=None, dia=None, enc_obs=None, t=None,
):
    """
    Permite ao encarregado actualizar os campos editáveis do candidato.
    Actualiza também o Catecumeno correspondente nos campos partilhados.
    """
    _acesso_preparacao(preparacao_nome, t, editar=True)

    # Verify the row belongs to this preparacao
    row = frappe.db.get_value(
        "Candidatos ao Sacramento Table",
        row_name,
        ["name", "catecumeno", "nome_completo", "parent", "parentfield", "situacao"],
        as_dict=True,
    )

    # quem "Não vai receber" não aparece no link, logo também não pode ser editado por ele
    if (not row or row.parent != preparacao_nome or row.parentfield != "candidatos_sacramento_table"
            or row.situacao == "Não vai receber"):
        frappe.throw(_("Candidato não encontrado nesta preparação"))

    # Build update dict for child row (all editable fields)
    child_updates = {}
    if dia is not None:
        child_updates["dia"] = dia
    if encarregado is not None:
        child_updates["encarregado"] = encarregado
    if contacto_encarregado is not None:
        child_updates["contacto_encarregado"] = contacto_encarregado
    if padrinhos is not None:
        child_updates["padrinhos"] = padrinhos
    if contacto_padrinhos is not None:
        child_updates["contacto_padrinhos"] = contacto_padrinhos
    if idade is not None:
        child_updates["idade"] = cint(idade)
    if data_de_nascimento is not None:
        child_updates["data_de_nascimento"] = data_de_nascimento
    if enc_obs is not None:
        child_updates["enc_obs"] = enc_obs

    if child_updates:
        antes = frappe.db.get_value(
            "Candidatos ao Sacramento Table", row_name, list(child_updates), as_dict=True
        ) or {}
        frappe.db.set_value("Candidatos ao Sacramento Table", row_name, child_updates)
        _registar_alteracao(preparacao_nome, row.catecumeno or row.nome_completo, antes, child_updates)

    # Os mesmos dados no Catecúmeno, e daí na turma e nas outras preparações em rascunho
    if row.catecumeno and child_updates:
        from portal.catequese.sincronizacao import CAMPOS_CANDIDATURA, gravar_no_catecumeno

        gravar_no_catecumeno(row.catecumeno, {
            CAMPOS_CANDIDATURA[campo]: valor for campo, valor in child_updates.items() if campo in CAMPOS_CANDIDATURA
        })

    return {"success": True}


def _registar_alteracao(preparacao, catecumeno, antes, depois):
    """Comentário na Preparação com o que mudou (para a coordenação rever/desfazer)."""
    linhas = []
    for campo, novo in depois.items():
        velho = antes.get(campo)
        if str(velho or "") != str(novo or ""):
            linhas.append(f"<li><b>{campo}</b>: {frappe.utils.escape_html(str(velho or '—'))} → "
                          f"{frappe.utils.escape_html(str(novo or '—'))}</li>")
    if not linhas:
        return
    origem = "link dos encarregados" if frappe.session.user == "Guest" else frappe.session.user
    frappe.get_doc({
        "doctype": "Comment",
        "comment_type": "Info",
        "reference_doctype": "Preparacao do Sacramento",
        "reference_name": preparacao,
        "content": f"Dados de <b>{frappe.utils.escape_html(catecumeno or '')}</b> alterados via {origem}:<ul>{''.join(linhas)}</ul>",
    }).insert(ignore_permissions=True)


@frappe.whitelist(allow_guest=True)
def get_catecumenos_publicos():
    """Lista pública de catecúmenos activos com info da turma."""
    catecumenos = frappe.db.sql("""
        SELECT
            c.name,
            c.fase,
            c.turma,
            c.sexo,
            t.local,
            t.dia,
            t.hora,
            t.catequista,
            t.catequista_adj
        FROM `tabCatecumeno` c
        LEFT JOIN `tabTurma` t ON c.turma = t.name
        WHERE c.status = 'Activo'
        ORDER BY c.name ASC
    """, as_dict=True)
    return catecumenos


# ─── Portal do Catequista (autenticado) ───────────────────────────────────────

def _default_field_config():
    """
    Static default config used when the portal configuration in Catequese Settings is empty.
    Always returns the common fields so the portal works out-of-the-box.
    """
    return [
        # ── Catecumeno ────────────────────────────────────────────────────────
        {"fieldname": "name",                 "label": "Nome",                 "fieldtype": "Data",       "options": "",     "show_in_table": True,  "show_in_panel": True,  "editable": False, "column_width": "lg", "panel_section": "",                        "source": "catecumeno",        "col_span": "2"},
        {"fieldname": "sexo",                 "label": "Sexo",                 "fieldtype": "Select",     "options": "M\nF", "show_in_table": True,  "show_in_panel": True,  "editable": True,  "column_width": "xs", "panel_section": "Dados Pessoais",          "source": "catecumeno",        "col_span": "1"},
        {"fieldname": "idade",                "label": "Idade",                "fieldtype": "Int",        "options": "",     "show_in_table": True,  "show_in_panel": True,  "editable": True,  "column_width": "xs", "panel_section": "Dados Pessoais",          "source": "catecumeno",        "col_span": "1"},
        {"fieldname": "data_de_nascimento",   "label": "Data de Nascimento",   "fieldtype": "Date",       "options": "",     "show_in_table": False, "show_in_panel": True,  "editable": True,  "column_width": "sm", "panel_section": "Dados Pessoais",          "source": "catecumeno",        "col_span": "2"},
        {"fieldname": "encarregado",          "label": "Encarregado",          "fieldtype": "Data",       "options": "",     "show_in_table": True,  "show_in_panel": True,  "editable": True,  "column_width": "md", "panel_section": "Encarregado de Educação", "source": "catecumeno",        "col_span": "2"},
        {"fieldname": "contacto_encarregado", "label": "Contacto Encarregado", "fieldtype": "Data",       "options": "",     "show_in_table": True,  "show_in_panel": True,  "editable": True,  "column_width": "sm", "panel_section": "Encarregado de Educação", "source": "catecumeno",        "col_span": "2"},
        {"fieldname": "padrinhos",            "label": "Padrinhos",            "fieldtype": "Data",       "options": "",     "show_in_table": False, "show_in_panel": True,  "editable": True,  "column_width": "md", "panel_section": "Padrinhos / Madrinhas",   "source": "catecumeno",        "col_span": "2"},
        {"fieldname": "contacto_padrinhos",   "label": "Contacto Padrinhos",   "fieldtype": "Data",       "options": "",     "show_in_table": False, "show_in_panel": True,  "editable": True,  "column_width": "sm", "panel_section": "Padrinhos / Madrinhas",   "source": "catecumeno",        "col_span": "2"},
        {"fieldname": "obs",                  "label": "Observações",          "fieldtype": "Small Text", "options": "",     "show_in_table": False, "show_in_panel": True,  "editable": True,  "column_width": "lg", "panel_section": "Observações",             "source": "catecumeno",        "col_span": "2"},
        # ── Turma Catecumenos (lista_catecumenos child table) ──────────────────
        {"fieldname": "total_presencas",      "label": "Presenças",            "fieldtype": "Int",        "options": "",     "show_in_table": True,  "show_in_panel": True,  "editable": True,  "column_width": "xs", "panel_section": "Presenças",               "source": "turma_catecumenos", "col_span": "1"},
        {"fieldname": "total_faltas",         "label": "Faltas",               "fieldtype": "Int",        "options": "",     "show_in_table": True,  "show_in_panel": True,  "editable": True,  "column_width": "xs", "panel_section": "Presenças",               "source": "turma_catecumenos", "col_span": "1"},
        # ── Turma ─────────────────────────────────────────────────────────────
        # show_in_header = shown in TurmaHeader banner
        # show_in_panel  = shown in catecumeno side panel (read-only)
        {"fieldname": "local",          "label": "Local",              "fieldtype": "Data", "options": "", "show_in_table": False, "show_in_panel": False, "show_in_header": True,  "editable": False, "column_width": "md", "panel_section": "Turma", "source": "turma", "col_span": "2"},
        {"fieldname": "dia",            "label": "Dia",                "fieldtype": "Data", "options": "", "show_in_table": False, "show_in_panel": False, "show_in_header": True,  "editable": False, "column_width": "sm", "panel_section": "Turma", "source": "turma", "col_span": "1"},
        {"fieldname": "hora",           "label": "Hora",               "fieldtype": "Data", "options": "", "show_in_table": False, "show_in_panel": False, "show_in_header": True,  "editable": False, "column_width": "sm", "panel_section": "Turma", "source": "turma", "col_span": "1"},
        {"fieldname": "catecismo",      "label": "Catecismo",          "fieldtype": "Data", "options": "", "show_in_table": False, "show_in_panel": False, "show_in_header": True,  "editable": False, "column_width": "lg", "panel_section": "Turma", "source": "turma", "col_span": "2"},
        {"fieldname": "catequista_adj", "label": "Catequista Adjunto", "fieldtype": "Data", "options": "", "show_in_table": False, "show_in_panel": False, "show_in_header": False, "editable": False, "column_width": "md", "panel_section": "Turma", "source": "turma", "col_span": "2"},
    ]


def _default_section_config():
    """Default section order/labels/icons matching _default_field_config panel_section values."""
    return [
        {"section_key": "Dados Pessoais",          "label": "Dados Pessoais",          "icon": "User"},
        {"section_key": "Encarregado de Educação",  "label": "Encarregado de Educação",  "icon": "Users"},
        {"section_key": "Padrinhos / Madrinhas",    "label": "Padrinhos / Madrinhas",    "icon": "Heart"},
        {"section_key": "Presenças",                "label": "Presenças",                "icon": "BookOpen"},
        {"section_key": "Observações",              "label": "Observações",              "icon": "MessageSquare"},
        {"section_key": "Turma",                    "label": "Turma",                    "icon": "MapPin"},
    ]


def _portal_settings():
    """Configuração do Portal do Catequista (separador nas Catequese Settings)."""
    return frappe.get_single("Catequese Settings")


def _load_section_config():
    """Load section config from Settings doc, falling back to defaults.
    Result is cached for the lifetime of the request via frappe.local."""
    cached = getattr(frappe.local, "_portal_section_config", None)
    if cached is not None:
        return cached

    doc = _portal_settings()
    if doc:
        if doc.get("sections"):
            result = [
                {
                    "section_key": row.section_key,
                    "label":       row.label,
                    "icon":        row.icon or "",
                }
                for row in doc.sections
            ]
            frappe.local._portal_section_config = result
            return result

    result = _default_section_config()
    frappe.local._portal_section_config = result
    return result


def _origem_real(fieldname, source):
    """Corrige a origem quando o campo não existe no DocType escolhido nas definições
    (ex.: motivo_permanencia acrescentado à mão com a origem por defeito "catecumeno").
    Com a origem errada o campo não era lido nem gravado e perdia as condições (depends_on)."""
    dt = _DOCTYPE_DA_ORIGEM.get(source)
    campo = _ALIAS_PORTAL.get(fieldname, fieldname)
    if not dt or fieldname == "name" or frappe.get_meta(dt).has_field(campo):
        return source
    for outra in ("turma_catecumenos", "catecumeno", "turma"):
        if outra != source and frappe.get_meta(_DOCTYPE_DA_ORIGEM[outra]).has_field(campo):
            return outra
    return source


def _load_field_config():
    """Load field config from Settings doc, falling back to defaults.
    Result is cached for the lifetime of the request via frappe.local."""
    cached = getattr(frappe.local, "_portal_field_config", None)
    if cached is not None:
        return cached

    doc = _portal_settings()
    if doc:
        if doc.field_config:
            result = [
                {
                    "fieldname": row.fieldname,
                    "label": row.label,
                    "fieldtype": row.fieldtype or "Data",
                    "options": row.options or "",
                    "show_in_table": bool(row.show_in_table),
                    "show_in_panel": bool(row.show_in_panel),
                    "show_in_header": bool(row.get("show_in_header")),
                    "editable": bool(row.editable),
                    "column_width": row.column_width or "sm",
                    "panel_section": row.panel_section or "",
                    "source": _origem_real(row.fieldname, row.source or "catecumeno"),
                    "col_span": row.col_span or "2",
                }
                for row in doc.field_config
            ]
            frappe.local._portal_field_config = result
            return result

    result = _default_field_config()
    frappe.local._portal_field_config = result
    return result



def _assert_catequista():
    """
    Verify the request comes from an authenticated catequista.
    Returns the Catequista document name (their full name identifier).
    Throws AuthenticationError / PermissionError otherwise.
    """
    user = frappe.session.user
    if user == "Guest":
        frappe.throw(_("Não autenticado"), frappe.AuthenticationError)

    cat = frappe.db.get_value("Catequista", {"user": user}, "name")
    if not cat:
        frappe.throw(_("Utilizador não é catequista"), frappe.PermissionError)

    return cat


# Campos do portal com outro nome no DocType (presenças/faltas têm nomes estáveis no portal)
_ALIAS_PORTAL = {"total_faltas": "nr_de_faltas"}
_DOCTYPE_DA_ORIGEM = {"catecumeno": "Catecumeno", "turma_catecumenos": "Turma Catecumenos", "turma": "Turma"}


def _com_condicoes(campos):
    """Junta a cada campo as condições definidas no DocType, para o portal as aplicar como o Frappe:
    depends_on (mostrar quando), mandatory_depends_on / reqd (obrigatório), read_only_depends_on.
    Mudar estas condições no DocType muda o portal sem tocar no código."""
    metas = {}
    out = []
    for c in campos:
        c = dict(c)
        dt = _DOCTYPE_DA_ORIGEM.get(c.get("source"))
        if dt:
            meta = metas.setdefault(dt, frappe.get_meta(dt))
            df = meta.get_field(_ALIAS_PORTAL.get(c["fieldname"], c["fieldname"]))
            if df:
                c["depends_on"] = df.depends_on or ""
                c["mandatory_depends_on"] = df.mandatory_depends_on or ""
                c["read_only_depends_on"] = df.read_only_depends_on or ""
                c["reqd"] = bool(df.reqd)
                c["description"] = df.description or ""
        out.append(c)
    return out


@frappe.whitelist()
def get_catecumeno_field_config():
    """Returns field config and section config for the catequista portal."""
    _assert_catequista()
    return {
        "fields":   _com_sugestoes(_com_condicoes(_load_field_config())),
        "sections": _load_section_config(),
    }


def _com_sugestoes(campos):
    """Junta aos motivos da pauta as sugestões (Catequese Settings + mais usados), para o portal
    as mostrar como botões por cima do texto. O motivo continua a ser texto livre."""
    from portal.catequese.utils import MOTIVO_DA_AVALIACAO, motivos_sugeridos

    por_campo = {campo: av for av, campo in MOTIVO_DA_AVALIACAO.items()}
    if not any(c.get("fieldname") in por_campo for c in campos):
        return campos
    sugestoes = motivos_sugeridos()
    for c in campos:
        av = por_campo.get(c.get("fieldname"))
        if av:
            c["sugestoes"] = sugestoes.get(av) or []
    return campos


_PORTAL_FIELD_SOURCES = [
    # (source key, DocType, label shown in the Settings picker)
    ("catecumeno",        "Catecumeno",        "Catecúmeno"),
    ("turma_catecumenos", "Turma Catecumenos", "Turma › linha do catecúmeno"),
    ("turma",             "Turma",             "Turma"),
]


def _portal_field_candidates():
    """
    Every field the portal can display, per source, with the row values a new
    Catequista Portal Field should get by default. Shared by the Settings field
    picker and sync_catecumeno_fields so both stay consistent.

    Each candidate carries `auto`: whether sync_catecumeno_fields adds it
    unattended (some Turma fields are only added when picked explicitly).
    """
    SKIP_TYPES = {
        "Section Break", "Column Break", "Tab Break", "HTML",
        "Heading", "Button", "Table", "Table MultiSelect", "Image",
        "Attach", "Attach Image", "Fold", "HTML Editor",
    }
    SKIP_FIELDS = {
        "name", "owner", "creation", "modified", "modified_by",
        "docstatus", "idx", "parent", "parenttype", "parentfield",
        "naming_series", "amended_from",
    }

    # Map Frappe fieldtypes that aren't in our allowed set to a safe equivalent
    ALLOWED_TYPES = {"Data", "Int", "Float", "Date", "Select", "Text", "Small Text", "Long Text", "Check", "Link"}
    FIELDTYPE_MAP = {
        "Text Editor":      "Text",
        "Markdown Editor":  "Text",
        "Code":             "Text",
        "Datetime":         "Date",
        "Time":             "Data",
        "Duration":         "Data",
        "Phone":            "Data",
        "Color":            "Data",
        "Password":         "Data",
        "Read Only":        "Data",
        "Autocomplete":     "Data",
        "Currency":         "Float",
        "Percent":          "Float",
        "Rating":           "Int",
        "Signature":        "Data",
        "Barcode":          "Data",
        "Geolocation":      "Data",
    }

    def _normalize_ft(ft):
        ft = FIELDTYPE_MAP.get(ft, ft)
        return ft if ft in ALLOWED_TYPES else "Data"

    def _candidate(source, f, **row):
        ft = _normalize_ft(f.fieldtype or "Data")
        base = {
            "source":         source,
            "fieldname":      f.fieldname,
            "label":          f.label or f.fieldname,
            "fieldtype":      ft,
            "options":        (f.options or "") if ft == "Select" else "",
            "show_in_table":  0,
            "show_in_panel":  1,
            "show_in_header": 0,
            "editable":       0,
            "column_width":   "sm",
            "panel_section":  "",
            "col_span":       "2",
            "auto":           True,
        }
        base.update(row)
        return base

    candidates = []

    # ── Catecumeno ─────────────────────────────────────────────────────────────
    # `name` is a pseudo-field (the document name = full name)
    candidates.append({
        "source": "catecumeno", "fieldname": "name", "label": "Nome", "fieldtype": "Data",
        "options": "", "show_in_table": 1, "show_in_panel": 1, "show_in_header": 0,
        "editable": 0, "column_width": "lg", "panel_section": "", "col_span": "2", "auto": True,
    })
    for f in frappe.get_meta("Catecumeno").fields:
        if f.fieldname in SKIP_FIELDS or f.fieldtype in SKIP_TYPES:
            continue
        candidates.append(_candidate("catecumeno", f))

    # ── Turma Catecumenos (lista_catecumenos) ──────────────────────────────────
    tc_meta = frappe.get_meta("Turma Catecumenos")
    tc_fieldnames = {f.fieldname for f in tc_meta.fields}

    # Presencas/faltas get stable aliases so the frontend always sees the same key
    PRESENCA_CANDIDATES = ["total_presencas"]
    FALTA_CANDIDATES    = ["total_faltas", "nr_de_faltas"]
    handled_tc_actuals  = set()

    for group, alias in [(PRESENCA_CANDIDATES, "total_presencas"), (FALTA_CANDIDATES, "total_faltas")]:
        actual = next((c for c in group if c in tc_fieldnames), None)
        if actual is None:
            continue
        handled_tc_actuals.add(actual)
        fobj = next(x for x in tc_meta.fields if x.fieldname == actual)
        candidates.append(_candidate(
            "turma_catecumenos", fobj,
            fieldname=alias, show_in_table=1, editable=1,
            column_width="xs", panel_section="Presenças", col_span="1",
        ))

    for f in tc_meta.fields:
        if f.fieldname in SKIP_FIELDS or f.fieldtype in SKIP_TYPES or f.fieldname in handled_tc_actuals:
            continue
        candidates.append(_candidate("turma_catecumenos", f, panel_section="Presenças"))

    # ── Turma ──────────────────────────────────────────────────────────────────
    # show_in_header = shown in TurmaHeader banner
    # show_in_panel  = shown as read-only section in the catecumeno side panel
    # Fields the frontend already shows elsewhere — offered in the picker, never auto-synced
    MANUAL_ONLY_TURMA = {"fase", "status", "catequista", "catequista_adj", "ano_lectivo", "total_catecumenos"}
    # Sensible defaults for known turma fields
    TURMA_DEFAULTS = {
        "local":          {"show_in_header": 1, "show_in_panel": 0, "column_width": "md"},
        "dia":            {"show_in_header": 1, "show_in_panel": 0, "column_width": "sm", "col_span": "1"},
        "hora":           {"show_in_header": 1, "show_in_panel": 0, "column_width": "sm", "col_span": "1"},
        "catecismo":      {"show_in_header": 1, "show_in_panel": 0, "column_width": "lg", "col_span": "2"},
        "catequista_adj": {"show_in_header": 0, "show_in_panel": 0, "column_width": "md"},
        "ano_lectivo":    {"show_in_header": 0, "show_in_panel": 0, "column_width": "sm"},
    }
    for f in frappe.get_meta("Turma").fields:
        if f.fieldname in SKIP_FIELDS or f.fieldtype in SKIP_TYPES:
            continue
        row = {"show_in_panel": 0, "panel_section": "Turma", "auto": f.fieldname not in MANUAL_ONLY_TURMA}
        row.update(TURMA_DEFAULTS.get(f.fieldname, {}))
        candidates.append(_candidate("turma", f, **row))

    return candidates


def _portal_row_from_candidate(c):
    """Strip picker-only keys so the dict can be appended as a Catequista Portal Field row."""
    return {k: v for k, v in c.items() if k != "auto"}


@frappe.whitelist()
def get_portal_field_candidates():
    """
    Lists the fields of Catecumeno, Turma Catecumenos and Turma that can be added
    to the portal, grouped by source. Used by the field picker on the Settings form,
    which adds the chosen rows client-side (the user then saves the form).
    """
    frappe.only_for("System Manager")

    configured = {row.fieldname for row in _portal_settings().field_config}

    by_source = {key: [] for key, _doctype, _label in _PORTAL_FIELD_SOURCES}
    for c in _portal_field_candidates():
        c = _portal_row_from_candidate(c)
        # Fieldnames are unique across sources in the config (the frontend keys values by fieldname)
        c["configured"] = c["fieldname"] in configured
        by_source[c["source"]].append(c)

    return [
        {"source": key, "doctype": doctype, "label": label, "fields": by_source[key]}
        for key, doctype, label in _PORTAL_FIELD_SOURCES
    ]


@frappe.whitelist()
def sync_catecumeno_fields():
    """
    Adds every portal field candidate not yet in the portal configuration, with
    its default visibility. Existing rows are never overwritten.
    The Settings form uses the field picker instead; kept for bench/scripts:
        bench execute portal.api.sync_catecumeno_fields
    """
    frappe.only_for("System Manager")

    doc = _portal_settings()

    existing = {row.fieldname for row in doc.field_config}
    added = 0
    for c in _portal_field_candidates():
        if not c["auto"] or c["fieldname"] in existing:
            continue
        doc.append("field_config", _portal_row_from_candidate(c))
        existing.add(c["fieldname"])
        added += 1

    doc.save(ignore_permissions=True)
    frappe.db.commit()
    return {"added": added}


@frappe.whitelist()
def get_catequista_session_info():
    """Verifica sessão e devolve informação do catequista autenticado."""
    cat = _assert_catequista()
    return {
        "catequista": cat,
        "user": frappe.session.user,
        "csrf_token": frappe.session.data.csrf_token,
    }


@frappe.whitelist()
def get_minha_turma():
    """
    Devolve todas as turmas activas do catequista autenticado (titular ou adjunto)
    com a lista completa de catecúmenos. Os campos seleccionados são determinados
    pela configuração do Portal do Catequista (Catequese Settings).
    """
    cat_name = _assert_catequista()
    e = frappe.db.escape(cat_name)

    # Load field config once — used for both turma and catecumeno column selection
    config = _load_field_config()

    # Always-needed turma fields
    TURMA_ALWAYS = {"name", "fase", "ano_lectivo", "local", "dia", "hora",
                    "catequista", "catequista_adj", "status"}
    # Add extra turma fields from config (source='turma')
    turma_meta_obj = frappe.get_meta("Turma")
    turma_meta_fields = {f.fieldname for f in turma_meta_obj.fields}
    extra_turma_cols = "".join(
        f",\n               `{entry['fieldname']}`"
        for entry in config
        if entry["source"] == "turma"
        and entry["fieldname"] not in TURMA_ALWAYS
        and entry["fieldname"] in turma_meta_fields
    )

    turmas = frappe.db.sql(f"""
        SELECT name, fase, ano_lectivo, local, dia, hora,
               catequista, catequista_adj, status{extra_turma_cols}
        FROM `tabTurma`
        WHERE (catequista = {e} OR catequista_adj = {e})
          AND status = 'Activo'
        ORDER BY fase ASC, name ASC
    """, as_dict=True)

    # Build SELECT cols from field config — only catecumeno source, skip 'name' (always selected)
    wanted_cat = [
        entry["fieldname"]
        for entry in config
        if entry["source"] == "catecumeno" and entry["fieldname"] != "name"
    ]
    # Always include status and fase (needed by the UI even if not in config)
    for always in ("fase", "status"):
        if always not in wanted_cat:
            wanted_cat.append(always)

    cat_meta = {f.fieldname for f in frappe.get_meta("Catecumeno").fields}
    extra_cols = "".join(
        f",\n                c.`{f}`" for f in wanted_cat if f in cat_meta
    )

    # Turma Catecumenos — presencas/faltas with stable aliases, plus other TC fields
    tc_meta_obj = frappe.get_meta("Turma Catecumenos")
    tc_meta = {f.fieldname for f in tc_meta_obj.fields}

    def _tc_col(candidates, alias):
        actual = next((c for c in candidates if c in tc_meta), None)
        return f"COALESCE(tc.`{actual}`, 0) AS {alias}" if actual else f"0 AS {alias}"

    presencas_col = _tc_col(["total_presencas"], "total_presencas")
    faltas_col    = _tc_col(["total_faltas", "nr_de_faltas"], "total_faltas")

    # Additional TC fields from config (direct select, no alias needed)
    ALIASED_TC = {"total_presencas", "total_faltas"}
    extra_tc_cols = "".join(
        f",\n                tc.`{entry['fieldname']}`"
        for entry in config
        if entry["source"] == "turma_catecumenos"
        and entry["fieldname"] not in ALIASED_TC
        and entry["fieldname"] in tc_meta
    )

    result = []
    for turma in turmas:
        catecumenos = frappe.db.sql(f"""
            SELECT
                c.name{extra_cols},
                tc.name  AS row_name,
                {presencas_col},
                {faltas_col}{extra_tc_cols}
            FROM `tabTurma Catecumenos` tc
            JOIN `tabCatecumeno` c ON c.name = tc.catecumeno
            WHERE tc.parent = %s
              AND tc.parentfield = 'lista_catecumenos'
            ORDER BY c.name ASC
        """, (turma.name,), as_dict=True)

        turma["catecumenos"] = catecumenos
        turma["total_catecumenos"] = len(catecumenos)

        # Fetch the programa da fase for this turma's fase + ano_lectivo
        programa = None
        if turma.get("fase") and turma.get("ano_lectivo"):
            programa = frappe.db.get_value(
                "Programa da Fase",
                {"fase": turma["fase"], "ano_lectivo": turma["ano_lectivo"]},
                ["titulo", "ficheiro"],
                as_dict=True,
            )
        turma["programa"] = programa or None

        result.append(turma)

    return result


@frappe.whitelist()
def atualizar_catecumeno(catecumeno_nome, row_name=None):
    """
    Actualiza campos do catecúmeno e da sua linha na turma (presenças/faltas, etc.).
    Os campos permitidos são determinados pela configuração do Portal do Catequista (Catequese Settings).
    O catequista só pode editar catecúmenos (e linhas) da sua própria turma.
    Os campos que existem nos dois sítios (encarregado, contactos, padrinhos, nascimento, idade,
    sexo, ficha) ficam iguais no Catecúmeno e na turma — ver catequese/sincronizacao.py.
    """
    from portal.catequese.sincronizacao import CAMPOS_PARTILHADOS, gravar_no_catecumeno

    cat_name = _assert_catequista()

    # Verify the catequista owns this catecumeno's turma
    turma_name = frappe.db.get_value("Catecumeno", catecumeno_nome, "turma")
    if not turma_name:
        frappe.throw(_("Catecúmeno não encontrado"), frappe.DoesNotExistError)

    turma = frappe.db.get_value(
        "Turma", turma_name,
        ["catequista", "catequista_adj"],
        as_dict=True,
    )
    if not turma or (turma.catequista != cat_name and turma.catequista_adj != cat_name):
        frappe.throw(_("Sem permissão para editar este catecúmeno"), frappe.PermissionError)

    # A linha tem de ser deste catecúmeno, nesta turma
    if row_name:
        linha = frappe.db.get_value("Turma Catecumenos", row_name, ["parent", "parenttype", "catecumeno"], as_dict=True)
        if not linha or linha.parenttype != "Turma" or linha.parent != turma_name or linha.catecumeno != catecumeno_nome:
            frappe.throw(_("Sem permissão para editar esta linha da turma"), frappe.PermissionError)

    # All POST params except the routing keys
    SKIP_KEYS = {"catecumeno_nome", "row_name", "cmd", "csrf_token", "type"}
    submitted = {k: v for k, v in frappe.form_dict.items() if k not in SKIP_KEYS}

    # Load config and meta once — reused for both catecumeno and TC field handling
    config      = _load_field_config()
    cat_meta_obj = frappe.get_meta("Catecumeno")
    cat_meta_map = {f.fieldname: f for f in cat_meta_obj.fields}

    def _converter(fobj, value):
        if fobj and fobj.fieldtype == "Check":
            return 1 if cint(value) else 0
        if fobj and fobj.fieldtype == "Int":
            return cint(value) if value not in (None, "") else None
        if fobj and fobj.fieldtype in ("Float", "Currency", "Percent"):
            return flt(value) if value not in (None, "") else None
        return value if value != "" else None

    # ── Catecumeno fields ──────────────────────────────────────────────────────
    editable_cat = {
        entry["fieldname"]
        for entry in config
        if entry["editable"] and entry["source"] == "catecumeno"
    } & set(cat_meta_map)

    cat_updates = {}
    for field, value in submitted.items():
        if field in editable_cat:
            cat_updates[field] = _converter(cat_meta_map.get(field), value)

    # ── Turma Catecumenos fields ───────────────────────────────────────────────
    row_updates = {}
    if row_name:
        tc_meta_obj = frappe.get_meta("Turma Catecumenos")
        tc_meta     = {f.fieldname for f in tc_meta_obj.fields}

        # Map alias → actual fieldname for presencas/faltas
        def _tc_actual(candidates):
            return next((c for c in candidates if c in tc_meta), None)

        pf = _tc_actual(["total_presencas"])
        ff = _tc_actual(["total_faltas", "nr_de_faltas"])
        alias_map = {}
        if pf: alias_map["total_presencas"] = pf
        if ff: alias_map["total_faltas"]    = ff

        # Editable TC fields from config (direct fieldnames, not aliases) — reuse config
        editable_tc_direct = {
            entry["fieldname"]
            for entry in config
            if entry["source"] == "turma_catecumenos"
            and entry["editable"]
            and entry["fieldname"] not in alias_map          # handled separately
            and entry["fieldname"] in tc_meta
        }

        # Aliased fields (presencas / faltas)
        for alias, actual in alias_map.items():
            if alias in submitted and submitted[alias] not in (None, ""):
                row_updates[actual] = max(0, cint(submitted[alias]))

        # Direct TC fields
        for field in editable_tc_direct:
            # vazio limpa o campo (ex.: apagar o motivo); só se ignora o que não foi enviado
            if field not in submitted:
                continue
            fobj = next((f for f in tc_meta_obj.fields if f.fieldname == field), None)
            row_updates[field] = _converter(fobj, submitted[field])

    # Campos partilhados editados na linha da turma são dados do catecúmeno: vão para o Catecúmeno
    # (que depois os copia para a linha), para nunca ficarem diferentes
    for field in [f for f in row_updates if f in CAMPOS_PARTILHADOS]:
        cat_updates.setdefault(field, row_updates.pop(field))

    if cat_updates:
        antes = frappe.db.get_value("Catecumeno", catecumeno_nome, list(cat_updates), as_dict=True) or {}
        gravar_no_catecumeno(catecumeno_nome, cat_updates)
        _registar_alteracao_catequista(catecumeno_nome, cat_name, antes, cat_updates)

    # Cada motivo só faz sentido com a sua pré-avaliação (Permanece / Desistente)
    if "pre_avaliacao" in row_updates:
        from portal.catequese.utils import limpar_motivos

        motivos = limpar_motivos({"pre_avaliacao": row_updates["pre_avaliacao"]})
        row_updates.update({k: v for k, v in motivos.items() if k != "pre_avaliacao"})

    if "renovacao" in row_updates:
        from portal.catequese.renovacao import preencher

        # Só quando a renovação muda (ex.: vazio → Sim): grava valor e data; senão fica o que já estava
        antes = frappe.db.get_value("Turma Catecumenos", row_name, "renovacao") or ""
        if antes != (row_updates["renovacao"] or ""):
            row_updates.update(preencher({
                "renovacao": row_updates["renovacao"],
                "valor_renovacao": row_updates.get("valor_renovacao"),
                "data_renovacao": row_updates.get("data_renovacao"),
            }))

    if row_updates:
        antes = frappe.db.get_value("Turma Catecumenos", row_name, ["idx"] + list(row_updates), as_dict=True) or {}
        frappe.db.set_value("Turma Catecumenos", row_name, row_updates)  # modified/modified_by = quem mexeu (rasto)
        frappe.db.set_value("Turma", turma_name, {"modified": frappe.utils.now(), "modified_by": frappe.session.user},
                            update_modified=False)
        _registar_versao_turma(turma_name, row_name, antes, row_updates)

    return {"success": True}


def _registar_versao_turma(turma, row_name, antes, depois):
    """Uma Version na Turma com o que mudou na linha, para aparecer na Actividade do formulário
    (o frappe.db.set_value não cria versões, ao contrário do doc.save)."""
    def _txt(v):
        return "" if v in (None, 0, "") else str(v)

    mudou = [[campo, antes.get(campo), novo] for campo, novo in depois.items()
             if _txt(antes.get(campo)) != _txt(novo)]
    if not mudou:
        return
    frappe.get_doc({
        "doctype": "Version", "ref_doctype": "Turma", "docname": turma,
        "data": frappe.as_json({"changed": [], "added": [], "removed": [],
                                "row_changed": [["lista_catecumenos", antes.get("idx"), row_name, mudou]]}),
    }).insert(ignore_permissions=True)


def _registar_alteracao_catequista(catecumeno, catequista, antes, depois):
    """Comentário no Catecúmeno com o que o catequista mudou no portal (histórico)."""
    linhas = []
    for campo, novo in depois.items():
        velho = antes.get(campo)
        if str(velho if velho not in (None, 0) else "") != str(novo if novo not in (None, 0) else ""):
            linhas.append(f"<li><b>{campo}</b>: {frappe.utils.escape_html(str(velho or '—'))} → "
                          f"{frappe.utils.escape_html(str(novo or '—'))}</li>")
    if linhas:
        frappe.get_doc({
            "doctype": "Comment", "comment_type": "Info",
            "reference_doctype": "Catecumeno", "reference_name": catecumeno,
            "content": f"Alterado no portal por {frappe.utils.escape_html(catequista)}:<ul>{''.join(linhas)}</ul>",
        }).insert(ignore_permissions=True)


@frappe.whitelist()
def alterar_senha(senha_atual, senha_nova):
    """Altera a senha do catequista autenticado após verificar a senha actual."""
    user = frappe.session.user
    if user == "Guest":
        frappe.throw(_("Não autenticado"), frappe.AuthenticationError)

    if not senha_nova or len(senha_nova.strip()) < 6:
        frappe.throw(_("A nova senha deve ter pelo menos 6 caracteres"))

    from frappe.utils.password import check_password, update_password
    try:
        check_password(user, senha_atual)
    except frappe.AuthenticationError:
        frappe.throw(_("Senha actual incorrecta"))

    update_password(user, senha_nova.strip())
    return {"success": True}


@frappe.whitelist()
def get_avisos_ativos():
    """Devolve os avisos activos que o catequista ainda deve ver."""
    user = frappe.session.user
    if user == "Guest":
        frappe.throw(_("Não autenticado"), frappe.AuthenticationError)

    # Resolve o nome do catequista ligado a este user
    catequista_name = frappe.db.get_value("Catequista", {"user": user}, "name")
    if not catequista_name:
        return []

    today = date.today().isoformat()

    # Pre-fetch catequista's active turmas (needed for fase/turma targeting)
    cat_turmas = frappe.db.sql("""
        SELECT name, fase FROM `tabTurma`
        WHERE (catequista = %s OR catequista_adj = %s) AND status = 'Activo'
    """, (catequista_name, catequista_name), as_dict=True)
    cat_fases       = {t.fase for t in cat_turmas}
    cat_turma_names = {t.name for t in cat_turmas}

    avisos = frappe.db.sql("""
        SELECT name, titulo, mensagem, prioridade, modo_exibicao, nr_exibicoes,
               tipo_destinatario, fase_destino, turma_destino,
               anexo, anexo_label, creation, data_fim
        FROM `tabCatequista Aviso`
        WHERE ativo = 1
          AND (data_fim IS NULL OR data_fim >= %s)
        ORDER BY
            CASE prioridade WHEN 'Urgente' THEN 0 ELSE 1 END ASC,
            modified DESC
    """, (today,), as_dict=True)

    resultado = []
    for aviso in avisos:
        # ── Targeting filter ──────────────────────────────────────────────────
        tipo = aviso.get("tipo_destinatario") or "Todos"

        if tipo == "Por Fase":
            if aviso.fase_destino not in cat_fases:
                continue

        elif tipo == "Por Turma":
            if aviso.turma_destino not in cat_turma_names:
                continue

        elif tipo == "Individuais":
            is_target = frappe.db.exists(
                "Catequista Aviso Destinatario",
                {"parent": aviso.name, "catequista": catequista_name},
            )
            if not is_target:
                continue

        # ── View-count filter ─────────────────────────────────────────────────
        log = frappe.db.get_value(
            "Catequista Aviso Log",
            {"aviso": aviso.name, "catequista": catequista_name},
            ["name", "visualizacoes"],
            as_dict=True,
        )
        views = log.visualizacoes if log else 0
        modo = aviso.modo_exibicao

        if modo == "Uma vez" and views >= 1:
            continue
        if modo == "N vezes" and views >= cint(aviso.nr_exibicoes or 1):
            continue

        # "Cada login" — apply hard cap when data_fim is not set
        if modo == "Cada login" and not aviso.get("data_fim"):
            creation_date = (
                aviso.creation.date()
                if hasattr(aviso.creation, "date")
                else date.fromisoformat(str(aviso.creation)[:10])
            )
            if date.today() > creation_date + timedelta(days=30):
                continue
        # Else "Cada login" — frontend filters per-session via sessionStorage

        resultado.append({
            "name":          aviso.name,
            "titulo":        aviso.titulo,
            "mensagem":      aviso.mensagem,
            "prioridade":    aviso.prioridade,
            "modo_exibicao": modo,
            "anexo":         aviso.get("anexo") or None,
            "anexo_label":   aviso.get("anexo_label") or None,
        })

    return resultado


@frappe.whitelist()
def marcar_aviso_visto(aviso_name):
    """Regista que o catequista autenticado viu e dispensou o aviso."""
    user = frappe.session.user
    if user == "Guest":
        frappe.throw(_("Não autenticado"), frappe.AuthenticationError)

    catequista_name = frappe.db.get_value("Catequista", {"user": user}, "name")
    if not catequista_name:
        frappe.throw(_("Catequista não encontrado"))

    # Verifica que o aviso existe
    if not frappe.db.exists("Catequista Aviso", aviso_name):
        frappe.throw(_("Aviso não encontrado"))

    log_name = frappe.db.get_value(
        "Catequista Aviso Log",
        {"aviso": aviso_name, "catequista": catequista_name},
        "name",
    )

    now = frappe.utils.now()
    if log_name:
        frappe.db.set_value(
            "Catequista Aviso Log",
            log_name,
            {
                "visualizacoes": frappe.db.get_value("Catequista Aviso Log", log_name, "visualizacoes") + 1,
                "ultima_visualizacao": now,
            },
        )
    else:
        doc = frappe.get_doc({
            "doctype": "Catequista Aviso Log",
            "aviso": aviso_name,
            "catequista": catequista_name,
            "visualizacoes": 1,
            "ultima_visualizacao": now,
        })
        doc.insert(ignore_permissions=True)

    frappe.db.commit()
    return {"success": True}


@frappe.whitelist()
def get_aviso_stats(aviso_name):
    """
    Devolve, para um dado aviso, quem já viu e quem ainda não viu.
    Usado pelo painel de estatísticas no formulário de Catequista Aviso.
    """
    aviso = frappe.get_doc("Catequista Aviso", aviso_name)

    # ── Quem já viu ──────────────────────────────────────────────────────────
    leram = frappe.db.sql("""
        SELECT catequista, visualizacoes, ultima_visualizacao
        FROM `tabCatequista Aviso Log`
        WHERE aviso = %s
        ORDER BY ultima_visualizacao DESC
    """, aviso_name, as_dict=True)

    leram_set = {row.catequista for row in leram}

    # ── Audiência alvo ───────────────────────────────────────────────────────
    tipo = aviso.tipo_destinatario or "Todos"

    if tipo == "Todos":
        rows = frappe.db.sql(
            "SELECT name FROM `tabCatequista` WHERE status = 'Activo' ORDER BY name",
            as_dict=True,
        )
        audiencia = {r.name for r in rows}

    elif tipo == "Por Fase":
        rows = frappe.db.sql(
            "SELECT catequista, catequista_adj FROM `tabTurma` WHERE fase = %s AND status = 'Activo'",
            aviso.fase_destino,
            as_dict=True,
        )
        audiencia = set()
        for t in rows:
            if t.catequista:     audiencia.add(t.catequista)
            if t.catequista_adj: audiencia.add(t.catequista_adj)

    elif tipo == "Por Turma":
        t = frappe.db.get_value(
            "Turma", aviso.turma_destino, ["catequista", "catequista_adj"], as_dict=True
        )
        audiencia = set()
        if t:
            if t.catequista:     audiencia.add(t.catequista)
            if t.catequista_adj: audiencia.add(t.catequista_adj)

    elif tipo == "Individuais":
        audiencia = {row.catequista for row in aviso.get("destinatarios", [])}

    else:
        audiencia = set()

    nao_leram = sorted(audiencia - leram_set)

    return {
        "leram":           [dict(r) for r in leram],
        "nao_leram":       nao_leram,
        "total_audiencia": len(audiencia),
    }


# ── Quotas ─────────────────────────────────────────────────────────────────────

_MESES = {
    "01": "Janeiro", "02": "Fevereiro", "03": "Março", "04": "Abril",
    "05": "Maio",    "06": "Junho",     "07": "Julho",  "08": "Agosto",
    "09": "Setembro","10": "Outubro",   "11": "Novembro","12": "Dezembro",
}


def _assert_system_manager():
    """Verifica que o utilizador autenticado tem perfil de System Manager."""
    user = frappe.session.user
    if user == "Guest":
        frappe.throw(_("Não autenticado"), frappe.AuthenticationError)
    if "System Manager" not in frappe.get_roles(user):
        frappe.throw(_("Sem permissão. Apenas gestores podem editar quotas."), frappe.PermissionError)


_MESES_PT = [
    "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
    "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
]
_MES_NORMALIZE = {
    **{f"{i:02d}": name for i, name in enumerate(_MESES_PT, 1)},
    **{str(i): name for i, name in enumerate(_MESES_PT, 1)},
    **{name: name for name in _MESES_PT},
}

def _norm_mes(mes):
    """Normalize a mes value to Portuguese name regardless of how it was stored."""
    return _MES_NORMALIZE.get(str(mes).strip(), mes)


@frappe.whitelist()
def get_quotas_grid(ano):
    """
    Admin — devolve grelha de quotas: todos os catequistas × 12 meses para o ano dado.
    Requer perfil System Manager.
    """
    _assert_system_manager()

    catequistas = frappe.db.sql(
        "SELECT name FROM `tabCatequista` WHERE status = 'Activo' ORDER BY name ASC", as_dict=True
    )

    quotas = frappe.db.sql("""
        SELECT name, catequista, mes, valor, data_pagamento, notas
        FROM `tabQuota Catequista`
        WHERE ano = %s
        ORDER BY catequista ASC, mes ASC
    """, (ano,), as_dict=True)

    quota_map = {}
    for q in quotas:
        quota_map[(q.catequista, _norm_mes(q.mes))] = {
            "name":           q.name,
            "valor":          float(q.valor or 0),
            "data_pagamento": q.data_pagamento,
            "notas":          q.notas or "",
        }

    result = []
    for c in catequistas:
        meses = {}
        total = 0.0
        for mes in ["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"]:
            entry = quota_map.get((c.name, mes))
            if entry:
                meses[mes] = entry
                total += entry["valor"]
        result.append({"catequista": c.name, "meses": meses, "total": total})

    return result


@frappe.whitelist()
def upsert_quota(catequista, ano, mes, valor, data_pagamento="", notas=""):
    """
    Admin — cria ou actualiza um registo de quota.
    Requer perfil System Manager.
    """
    _assert_system_manager()

    try:
        valor_f = float(valor or 0)
    except (ValueError, TypeError):
        frappe.throw(_("Valor inválido"))

    if valor_f <= 0:
        frappe.throw(_("O valor deve ser maior que zero"))

    existing = frappe.db.get_value(
        "Quota Catequista",
        {"catequista": catequista, "ano": ano, "mes": mes},
        "name",
    )

    if existing:
        doc = frappe.get_doc("Quota Catequista", existing)
        doc.valor          = valor_f
        doc.data_pagamento = data_pagamento or None
        doc.notas          = notas or ""
        doc.save(ignore_permissions=True)
    else:
        doc = frappe.new_doc("Quota Catequista")
        doc.catequista     = catequista
        doc.ano            = ano
        doc.mes            = mes
        doc.valor          = valor_f
        doc.data_pagamento = data_pagamento or None
        doc.notas          = notas or ""
        doc.insert(ignore_permissions=True)

    frappe.db.commit()
    return {"success": True, "name": doc.name}


@frappe.whitelist()
def delete_quota(quota_name):
    """
    Admin — elimina um registo de quota.
    Requer perfil System Manager.
    """
    _assert_system_manager()

    if not frappe.db.exists("Quota Catequista", quota_name):
        frappe.throw(_("Quota não encontrada"))

    frappe.delete_doc("Quota Catequista", quota_name, ignore_permissions=True)
    frappe.db.commit()
    return {"success": True}


@frappe.whitelist()
def get_proximos_retiros():
    """
    Portal Catequista — returns upcoming Plano de Retiro records for the
    catequista's fases only (estado = Planeado, data >= today).
    """
    cat_name = _assert_catequista()

    turma_fases = frappe.db.sql("""
        SELECT DISTINCT fase FROM `tabTurma`
        WHERE (catequista = %s OR catequista_adj = %s)
          AND status = 'Activo'
          AND fase IS NOT NULL AND fase != ''
    """, (cat_name, cat_name), as_dict=True)

    if not turma_fases:
        return []

    fases = [r.fase for r in turma_fases]
    placeholders = ", ".join(["%s"] * len(fases))
    today = frappe.utils.today()

    retiros = frappe.db.sql(f"""
        SELECT
            p.name, p.titulo, p.data, p.local, p.tema, p.orador, p.estado,
            p.fase_1, p.fase_2
        FROM `tabPlano de Retiro` p
        WHERE p.estado = 'Planeado'
          AND p.data >= %s
          AND (p.fase_1 IN ({placeholders}) OR p.fase_2 IN ({placeholders}))
        ORDER BY p.data ASC
        LIMIT 5
    """, [today] + fases + fases, as_dict=True)

    return retiros


@frappe.whitelist()
def get_quotas_resumo(ano=""):
    """
    Portal Catequista — devolve resumo de quotas de todos os catequistas.
    Requer sessão de catequista.
    """
    _assert_catequista()

    if not ano:
        ano = str(frappe.utils.now_datetime().year)

    catequistas = frappe.db.sql(
        "SELECT name FROM `tabCatequista` WHERE status = 'Activo' ORDER BY name ASC", as_dict=True
    )

    quotas = frappe.db.sql("""
        SELECT catequista, mes, valor, data_pagamento
        FROM `tabQuota Catequista`
        WHERE ano = %s
        ORDER BY catequista ASC, mes ASC
    """, (ano,), as_dict=True)

    quota_map = {}
    for q in quotas:
        quota_map.setdefault(q.catequista, {})[_norm_mes(q.mes)] = {
            "valor":          float(q.valor or 0),
            "data_pagamento": q.data_pagamento,
        }

    total_geral = 0.0
    result = []
    for c in catequistas:
        meses  = quota_map.get(c.name, {})
        total  = sum(m["valor"] for m in meses.values())
        total_geral += total
        result.append({
            "catequista":  c.name,
            "meses":       meses,
            "total":       total,
            "meses_pagos": len(meses),
        })

    return {
        "catequistas":       result,
        "ano":               ano,
        "total_geral":       total_geral,
        "total_catequistas": len(catequistas),
    }


# ── Pauta (impressão) ─────────────────────────────────────────────────────────

PAUTA_PRINT_FORMAT = "Pauta Catequista"


@frappe.whitelist(methods=["GET"])
def imprimir_pauta(turma, download=0):
    """PDF da pauta (nome, nº de faltas, resultado) de uma turma do catequista autenticado,
    no formato de impressão "Pauta Catequista" com o cabeçalho (Letter Head) padrão.
    download=1 descarrega o ficheiro; senão abre no browser para imprimir.
    O catequista não precisa de permissão de impressão na Turma: só pode pedir as suas."""
    cat_name = _assert_catequista()
    t = frappe.db.get_value("Turma", turma, ["name", "catequista", "catequista_adj"], as_dict=True)
    if not t or cat_name not in (t.catequista, t.catequista_adj):
        frappe.throw(_("Esta turma não é sua."), frappe.PermissionError)

    frappe.flags.ignore_print_permissions = True
    try:
        pdf = frappe.get_print("Turma", turma, PAUTA_PRINT_FORMAT, as_pdf=True)
    finally:
        frappe.flags.ignore_print_permissions = False

    frappe.local.response.filename = f"Pauta - {turma}.pdf"
    frappe.local.response.filecontent = pdf
    frappe.local.response.type = "download" if cint(download) else "pdf"
