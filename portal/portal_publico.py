"""
Portal público: o que aparece no menu do topo e no "Acesso rápido", e a Pauta pública.

Tudo se configura em Catequese Settings → separador "Portal Público".
- Menu e atalhos: cada link tem um visto (mostrar/esconder). "Início" aparece sempre.
- Pauta: só é servida quando "Publicar a pauta" está marcado. Mostra o nome, a turma e o resultado
  (Transita / Permanece / "A confirmar"); nunca contactos, motivos nem a renovação.
  Desistentes só aparecem se "Mostrar desistentes" estiver marcado.
- Aniversários: "Mostrar aniversários no portal" desligado esconde-os em todo o lado
  (menu, atalhos, página inicial) e a API pública deixa de os devolver.
"""

import frappe
from frappe.utils import cint

from portal.catequese.utils import ano_actual

# Visto → link (a ordem é a do menu)
MENU = (
    ("menu_catecumenos", "/catecumenos"),
    ("menu_turmas", "/turmas"),
    ("menu_pesquisa", "/pesquisa"),
    ("menu_aniversarios", "/aniversarios"),
    ("menu_pauta", "/pauta"),
)
ATALHOS = (
    ("atalho_turmas", "/turmas"),
    ("atalho_pesquisa", "/pesquisa"),
    ("atalho_aniversarios", "/aniversarios"),
    ("atalho_pauta", "/pauta"),
)
INICIO = (
    ("inicio_aniversarios", "aniversarios"),
    ("inicio_catecumenos", "catecumenos"),
)
CAMPOS_PAUTA = ("pauta_publicada", "pauta_ano", "pauta_mostrar_desistentes", "pauta_aviso")
CAMPOS_GERAIS = ("aniversarios_publicos",)


def _settings():
    try:
        return frappe.get_cached_doc("Catequese Settings")
    except frappe.DoesNotExistError:
        return frappe._dict()


def _visto(s, campo):
    """Valor do visto; vazio (campo novo nunca gravado) = o padrão do DocType."""
    v = s.get(campo)
    if v is None:
        v = frappe.get_meta("Catequese Settings").get_field(campo).default
    return bool(cint(v))


def pauta_publicada(s=None):
    return _visto(s or _settings(), "pauta_publicada")


def aniversarios_publicos(s=None):
    return _visto(s or _settings(), "aniversarios_publicos")


@frappe.whitelist(allow_guest=True)
def get_config():
    """Configuração do portal público: links do menu, atalhos e blocos da página inicial."""
    s = _settings()
    pauta = pauta_publicada(s)
    aniversarios = aniversarios_publicos(s)

    def mostra(link):
        # sem pauta publicada não há link da pauta; aniversários desligados escondem tudo deles
        return (link != "/pauta" or pauta) and (link.lstrip("/") != "aniversarios" or aniversarios)

    return {
        "menu": [link for campo, link in MENU if _visto(s, campo) and mostra(link)],
        "atalhos": [link for campo, link in ATALHOS if _visto(s, campo) and mostra(link)],
        "inicio": [bloco for campo, bloco in INICIO if _visto(s, campo) and mostra(bloco)],
        "pauta": pauta,
        "aniversarios": aniversarios,
    }


@frappe.whitelist(allow_guest=True)
def get_pauta():
    """Pauta pública do ano configurado (ou o actual): turmas e, por turma, nome e resultado."""
    s = _settings()
    if not pauta_publicada(s):
        return {"publicada": False}

    from portal.catequese.page.pauta.pauta import dados

    ano = s.get("pauta_ano") or ano_actual()
    d = dados(ano)
    com_desistentes = _visto(s, "pauta_mostrar_desistentes")

    alunos = {}
    for l in d["avaliados"] + d["por_avaliar"]:
        res = l.pre_avaliacao or ""
        if res == "Desistente" and not com_desistentes:
            continue
        alunos.setdefault(l.turma, []).append({"nome": l.catecumeno, "resultado": res or None})

    turmas = []
    for t in d["turmas"]:
        ls = sorted(alunos.get(t["name"], []), key=lambda a: a["nome"])
        if not ls:
            continue
        turmas.append({
            "turma": t["name"], "fase": t["fase"],
            "catequista": t["catequista"], "catequista_adj": t["catequista_adj"],
            "local": t["local"], "dia": t["dia"], "hora": t["hora"],
            "fase_transita": t["fase_transita"], "fase_permanece": t["fase_permanece"],
            "total": len(ls),
            "transita": sum(1 for a in ls if a["resultado"] == "Transita"),
            "permanece": sum(1 for a in ls if a["resultado"] == "Permanece"),
            "a_confirmar": sum(1 for a in ls if not a["resultado"]),
            "alunos": ls,
        })

    return {
        "publicada": True,
        "ano": ano,
        "ano_seguinte": str(int(ano) + 1) if str(ano).isdigit() else None,
        "aviso": s.get("pauta_aviso") or None,
        "fases": d["fases"],
        "turmas": turmas,
    }
