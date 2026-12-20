import frappe

@frappe.whitelist()
def suggest_turma(fase):
    

    turmas = frappe.get_all("Turma",
        filters={
            "fase": fase,
            "status": "Activo"
        },
        fields=["name"],
        order_by="creation asc"
    )

    if not turmas:
        return None

    min_count = None
    suggested_turma = None

    for turma in turmas:
        count = frappe.db.count("Turma Catecumenos", {"parent": turma.name})
        frappe.logger().info(f"[DEBUG] {turma.name} tem {count} catecumenos")

        if min_count is None or count < min_count:
            min_count = count
            suggested_turma = turma.name

    return suggested_turma


import frappe

@frappe.whitelist(allow_guest=True)  # usado pela página pública da paróquia
def get_turma_catecumenos():
    turmas = frappe.db.sql("""
        SELECT 
            name, 
            local, 
            dia, 
            hora, 
            fase,
            catequista,
            catequista_adj
        FROM `tabTurma`
        WHERE status = 'Activo'
        ORDER BY local ASC, catequista ASC
    """, as_dict=True)

    turma_dict = {}
    for turma in turmas:
        # Corrigido: agora com JOIN para buscar nome do catecumeno
        catecumenos = frappe.db.sql("""
            SELECT 
                tc.catecumeno,
                c.name AS catecumeno_nome
            FROM `tabTurma Catecumenos` tc
            LEFT JOIN `tabCatecumeno` c ON tc.catecumeno = c.name
            WHERE tc.parent = %s
            ORDER BY c.name ASC
        """, (turma.name,), as_dict=True)

        turma_dict[turma.name] = {
            "local": turma.local,
            "dia": turma.dia,
            "hora": turma.hora,
            "fase": turma.fase,
            "catequista": turma.catequista,
            "catequista_adj": turma.catequista_adj,
            "catecumenos": catecumenos
        }

    return turma_dict




# ── Mover catecúmenos entre turmas ─────────────────────────────────────────────
# (usado pela Troca de Turma e por "Mover em massa"; era Server Script)

# Ao mudar de turma, a linha da turma antiga vem com o catecúmeno.
# Do mesmo ano lectivo (troca a meio do ano): tudo o que foi registado nesse ano.
CAMPOS_DO_ANO = (
    "estado", "observacoes", "pre_avaliacao", "motivo_permanencia", "motivo_desistencia",
    "transita_automatico", "nr_de_faltas", "renovacao", "valor_renovacao", "data_renovacao",
    "renovacao_coordenacao",
)
# Valem sempre, mesmo vindo de uma turma de outro ano.
CAMPOS_SEMPRE = ("ficha_de_catecumeno", "padrinhos", "contacto_padrinhos")


def remover_da_turma(turma, catecumenos):
    """Retira os catecúmenos da lista da turma (um único save).
    Devolve {catecumeno: dados da linha retirada} (com "_ano" = ano lectivo da turma)."""
    doc = frappe.get_doc("Turma", turma)
    retiradas = {}
    ficam = []
    for r in doc.lista_catecumenos:
        if r.catecumeno in catecumenos:
            dados = {c: r.get(c) for c in CAMPOS_DO_ANO + CAMPOS_SEMPRE}
            dados["_ano"] = doc.get("ano_lectivo")
            retiradas[r.catecumeno] = dados
        else:
            ficam.append(r)
    doc.lista_catecumenos = ficam
    doc.save(ignore_permissions=True)
    return retiradas


def adicionar_a_turma(turma, catecumenos, linhas_antigas=None):
    """Acrescenta os catecúmenos (documentos Catecumeno) à lista da turma.
    `linhas_antigas` ({catecumeno: dados}, de remover_da_turma) passa os dados da turma antiga."""
    doc = frappe.get_doc("Turma", turma)
    linhas_antigas = linhas_antigas or {}
    ja_estao = {r.catecumeno for r in doc.lista_catecumenos}
    for catec in catecumenos:
        if catec.name in ja_estao:
            continue
        row = doc.append("lista_catecumenos", {})
        row.catecumeno = catec.name
        row.fase = doc.get("fase")
        row.turma = doc.name
        row.idade = catec.get("idade")
        row.contacto = catec.get("contacto")
        row.data_de_nascimento = catec.get("data_de_nascimento")
        row.encarregado = catec.get("encarregado")
        row.sexo = catec.get("sexo")
        row.renovacao = ""  # evita o default 0 que quebra o Select
        # Da ficha do catecúmeno, se a linha antiga não os tiver
        row.ficha_de_catecumeno = catec.get("ficha_de_catecumeno") or 0
        row.padrinhos = catec.get("padrinhos")
        row.contacto_padrinhos = catec.get("contacto_padrinhos")

        antiga = linhas_antigas.get(catec.name)
        if antiga:
            campos = CAMPOS_SEMPRE
            if antiga.get("_ano") and antiga.get("_ano") == doc.get("ano_lectivo"):
                campos = CAMPOS_SEMPRE + CAMPOS_DO_ANO
            for c in campos:
                if antiga.get(c) not in (None, ""):
                    row.set(c, antiga.get(c))
        if not row.estado:
            row.estado = "Activo"

    # Sanear também as linhas já existentes
    for row in doc.lista_catecumenos:
        if row.renovacao not in ("Sim", "Não", "Isento"):
            row.renovacao = ""
    doc.save(ignore_permissions=True)
    return doc


@frappe.whitelist()
def mover_catecumenos_em_massa(catecumenos, turma_antiga, nova_turma):
    """Move vários catecúmenos de uma turma para outra (botão na Turma)."""
    catecumenos = frappe.parse_json(catecumenos)
    if not catecumenos:
        frappe.throw("Nenhum catecúmeno seleccionado.")
    if turma_antiga == nova_turma:
        frappe.throw("A turma de destino tem de ser diferente da turma actual.")

    frappe.get_doc("Turma", turma_antiga)  # valida que existe
    antigas = remover_da_turma(turma_antiga, catecumenos)
    docs = [frappe.get_doc("Catecumeno", c) for c in catecumenos]
    nova = adicionar_a_turma(nova_turma, docs, antigas)

    for c in docs:
        frappe.db.set_value("Catecumeno", c.name, {"turma": nova.name, "fase": nova.fase})

    return {"total": len(docs), "nova_turma": nova.name, "fase": nova.fase}
