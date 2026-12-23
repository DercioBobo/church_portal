"""
Painel da Catequese — página inicial com todas as páginas da app.

A lista é automática: todas as Pages dos módulos da app `portal` a que o
utilizador tem acesso. O registo PAGINAS só acrescenta ícone, grupo e
descrição; uma página nova sem registo aparece em "Outras".
"""

import frappe

from portal.catequese.utils import ano_actual, definicao

PAINEL = "painel-catequese"

GRUPOS = ["Consulta", "Sacramentos", "Ano lectivo", "Planeamento", "Finanças", "Outras"]

PAGINAS = {
    "consulta-rapida": {
        "icone": "🔎", "grupo": "Consulta", "ordem": 1,
        "descricao": "Fases, turmas, catequistas e contactos dos encarregados num só sítio.",
    },
    "qualidade-dados": {
        "icone": "🩺", "grupo": "Consulta", "ordem": 2,
        "descricao": "Registos incompletos ou incoerentes, com correcções rápidas.",
    },
    "aniversariantes-hoje": {
        "icone": "🎂", "grupo": "Consulta", "ordem": 3,
        "descricao": "Catecúmenos que fazem anos hoje.",
    },
    "painel-sacramentos": {
        "icone": "✝️", "grupo": "Sacramentos", "ordem": 1,
        "descricao": "Quem não recebeu o Baptismo, a 1ª Comunhão ou o Crisma, porquê, e onde está agora.",
    },
    "gerir-preparacao": {
        "icone": "📋", "grupo": "Sacramentos", "ordem": 2,
        "descricao": "Preparação do sacramento: fichas, pagamentos, dia e situação de cada candidato numa só tabela.",
    },
    "inscricoes-online": {
        "icone": "🧾", "grupo": "Ano lectivo", "ordem": 1.5,
        "descricao": "A família preenche a ficha no telemóvel (código QR) ou aqui; aparece na lista para confirmar.",
    },
    "receber-fichas": {
        "icone": "🗂️", "grupo": "Ano lectivo", "ordem": 2,
        "descricao": "O encarregado entrega a ficha: escreve-se o nome, Enter, fica marcada.",
    },
    "abrir-encerrar-ano": {
        "icone": "📅", "grupo": "Ano lectivo", "ordem": 1,
        "descricao": "Lista de verificação para encerrar o ano e preparar o seguinte.",
    },
    "turmas": {
        "icone": "🏫", "grupo": "Ano lectivo", "ordem": 0,
        "descricao": "Todas as turmas do ano: catecúmenos, pauta, renovações, mover, acrescentar e criar turmas.",
    },
    "pauta": {
        "icone": "📝", "grupo": "Ano lectivo", "ordem": 3,
        "descricao": "Transita, Permanece ou Desistente: o que cada catequista já marcou e as turmas que faltam.",
    },
    "apuramento": {
        "icone": "🎓", "grupo": "Ano lectivo", "ordem": 4,
        "descricao": "Fechar as turmas de cada fase e criar as do ano seguinte: pauta, verificação, pré-visualização.",
    },
    "plano-anual": {
        "icone": "🗓️", "grupo": "Planeamento", "ordem": 1,
        "descricao": "Actividades do ano: datas, responsáveis, estado e orçamento.",
    },
    "rollover-plano": {
        "icone": "🔁", "grupo": "Planeamento", "ordem": 2,
        "descricao": "Proposta do plano do ano seguinte: copiar, discutir em reunião, imprimir e finalizar.",
    },
    "plano-retiro": {
        "icone": "⛪", "grupo": "Planeamento", "ordem": 3,
        "descricao": "Retiros por fase: datas, locais, oradores e programa.",
    },
    "renovacoes": {
        "icone": "💳", "grupo": "Finanças", "ordem": 2,
        "descricao": "Quem renovou e quanto, por turma e por ano, e o que cada catequista já entregou.",
    },
    "despesas-catequese": {
        "icone": "💰", "grupo": "Finanças", "ordem": 1,
        "descricao": "Receitas, despesas e quotas do ministério.",
    },
}

# Atalhos para os registos (DocTypes): (doctype, rótulo, ícone, grupo). Ficam no mesmo separador que
# as páginas do mesmo grupo. Um DocType novo da app que não esteja aqui nem em OCULTOS aparece
# sozinho em "Registos" (ver _registos).
REGISTOS = [
    # Ano lectivo: o ciclo das turmas
    ("Inscricao", "Inscrições", "🧾", "Ano lectivo"),
    ("Alocacao em Massa", "Alocação em Massa", "📥", "Ano lectivo"),
    ("Apuramento de Turmas", "Apuramentos (registos)", "🗂️", "Ano lectivo"),
    ("Troca de Turma", "Troca de Turma", "🔀", "Ano lectivo"),
    ("Transferencia de Catecumeno", "Transferências", "🚪", "Ano lectivo"),
    # Sacramentos
    ("Preparacao do Sacramento", "Preparações do Sacramento", "✝️", "Sacramentos"),
    ("Sacramento Nao Recebido", "Sacramentos não recebidos", "⏳", "Sacramentos"),
    ("Profissao de Fe", "Profissão de Fé", "🙏", "Sacramentos"),
    ("Livro de Baptismo", "Livro de Baptismo", "📖", "Sacramentos"),
    ("Livro de Primeira Comunhao", "Livro de 1ª Comunhão", "📖", "Sacramentos"),
    ("Livro de Crisma", "Livro de Crisma", "📖", "Sacramentos"),
    # Planeamento
    ("Programa da Fase", "Programa da Fase", "📚", "Planeamento"),
    ("Relatorio Anual", "Relatório Anual", "📄", "Planeamento"),
    # Registos
    ("Catecumeno", "Catecúmenos", "👦", "Registos"),
    ("Turma", "Turmas (lista)", "👥", "Registos"),
    ("Catequista", "Catequistas", "🙋", "Registos"),
    ("Catequista Aviso", "Avisos aos catequistas", "📣", "Registos"),
    ("Fiel", "Fiéis", "⛪", "Registos"),
    ("Nucleo", "Núcleos", "🏘️", "Registos"),
    # Configuração
    ("Fase", "Fases", "🪜", "Configuração"),
    ("Ano Lectivo", "Anos Lectivos", "📅", "Configuração"),
    ("Sacramento", "Sacramentos", "🕊️", "Configuração"),
    ("Tipologia Actividade", "Tipologias de Actividade", "🏷️", "Configuração"),
    ("Catequese Settings", "Catequese Settings", "⚙️", "Configuração"),
]

# DocTypes que não precisam de atalho: geridos por uma página, ou registos técnicos
OCULTOS = {
    "Actividade do Plano",      # página Plano Anual
    "Proposta do Plano",        # página Rollover do Plano
    "Plano de Retiro",          # página Plano de Retiros
    "Despesa Catequese", "Receita Catequese", "Quota Catequista",   # página Despesas
    "Catequista Aviso Log",     # registo técnico dos avisos enviados
    "Inactivar Catecumeno",     # antigo, sem uso
}
GRUPOS_REGISTOS = ["Ano lectivo", "Sacramentos", "Planeamento", "Finanças", "Registos", "Configuração"]


def _registos():
    """Atalhos visíveis para o utilizador: os de REGISTOS e qualquer outro DocType principal da app
    (não tabela, não Single) que não esteja em OCULTOS — esse vai para "Registos"."""
    conhecidos = {r[0] for r in REGISTOS}
    lista = list(REGISTOS)
    for dt in frappe.get_all("DocType", filters={"module": ["in", _modulos()], "istable": 0, "issingle": 0},
                             pluck="name", order_by="name asc"):
        if dt not in conhecidos and dt not in OCULTOS:
            lista.append((dt, dt, "📄", "Registos"))

    ordem = {g: i for i, g in enumerate(GRUPOS_REGISTOS)}
    out = []
    for dt, rotulo, icone, grupo in sorted(lista, key=lambda r: ordem.get(r[3], 99)):   # estável: mantém a ordem
        try:
            pode = frappe.has_permission(dt, "read")
        except Exception:
            pode = False
        if pode:
            out.append({"doctype": dt, "rotulo": rotulo, "icone": icone, "grupo": grupo,
                        "rota": "/app/" + frappe.scrub(dt).replace("_", "-")})
    return out


def _modulos():
    return frappe.get_module_list("portal")


@frappe.whitelist()
def get_painel():
    paginas = []
    for p in frappe.get_all("Page", filters={"module": ["in", _modulos()]},
                            fields=["name", "title", "module"]):
        if p.name == PAINEL or not frappe.get_doc("Page", p.name).is_permitted():
            continue
        meta = PAGINAS.get(p.name, {})
        paginas.append({
            "name": p.name,
            "titulo": p.title or p.name,
            "icone": meta.get("icone", "📄"),
            "grupo": meta.get("grupo", "Outras"),
            "ordem": meta.get("ordem", 99),
            "descricao": meta.get("descricao", ""),
        })
        # A vista "À espera de turma" da página Turmas tem atalho próprio, com o número no ícone
        if p.name == "turmas":
            paginas.append({
                "name": "turmas/pendentes",
                "titulo": "À espera de turma",
                "icone": "📥",
                "grupo": "Ano lectivo",
                "ordem": 0.5,
                "descricao": "Quem não tem turma (ou está numa turma encerrada): turma sugerida e alocar.",
                "contagem": _pendentes(),
            })

    grupos = []
    for g in GRUPOS:
        itens = sorted([p for p in paginas if p["grupo"] == g], key=lambda x: (x["ordem"], x["titulo"]))
        if itens:
            grupos.append({"nome": g, "paginas": itens})

    return {
        "grupos": grupos,
        "registos": _registos(),
        "resumo": _resumo(),
        "paroquia": definicao("paroquia"),
        "ano": ano_actual(),
        "utilizador": frappe.utils.get_fullname(frappe.session.user).split(" ")[0],
    }


def _pendentes():
    try:
        from portal.catequese.page.turmas.turmas import _contar_pendentes
        return _contar_pendentes()
    except Exception:
        return None


def _resumo():
    def contar(dt, filtros):
        try:
            return frappe.db.count(dt, filtros) if frappe.has_permission(dt, "read") else None
        except Exception:
            return None

    ano = ano_actual()
    tiles = [
        ("Catecúmenos activos", contar("Catecumeno", {"status": "Activo"}), "/app/catecumeno?status=Activo"),
        ("Turmas activas", contar("Turma", {"status": "Activo", **({"ano_lectivo": ano} if ano else {})}),
         "/app/turma?status=Activo"),
        ("Catequistas activos", contar("Catequista", {"status": "Activo"}), "/app/catequista?status=Activo"),
        ("Pré-inscrições pendentes", contar("Catecumeno", {"status": "Pendente"}), "/app/catecumeno?status=Pendente"),
    ]
    return [{"rotulo": r, "valor": v, "rota": rota} for r, v, rota in tiles if v is not None]
