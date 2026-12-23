"""
Definições da catequese e ano lectivo actual — ponto único para todo o código.
"""

import re
import unicodedata
from datetime import date

import frappe
from frappe.utils import cint

# Valores usados quando as Catequese Settings ainda não foram preenchidas
PADROES = {
    "paroquia": "PARÓQUIA NOSSA SENHORA DA ASSUNÇÃO - LIBERDADE",
    "comunidades": "COMUNIDADE SEDE E SANTA ANA – MASTRONG",
    "ministerio": "MINISTÉRIO DA CATEQUESE E FORMAÇÃO PERMANENTE",
    "comunidade_sede": "Assunção",
    "local": "Matola",
    "tamanho_minimo": 20,
    "tamanho_ideal": 25,
    "tamanho_maximo": 30,
    "fase_apos_baptismo": "1º Ano de Aprofundamento",
    "link_validade_dias": 7,
    "link_permite_editar": 1,
    "palavras_zona": "ZV, Zona V, Zona 5",
    "palavras_vigararia": "Vigararia, Vigararias",
    "palavras_arquidiocese": "Arquidiocese, Arquidiocesano, Arquidiocesana",
    "rollover_copiar_extraordinarias": 0,
    "valor_renovacao": 0,
    "inscricao_online_aberta": 0,
    "inscricao_online_mensagem": "Mostre este número à coordenação da catequese.",
    "motivos_permanencia": "Falta de comparência\nNunca apareceu\nMuitas faltas\nNão sabe as orações\nIdade",
    "motivos_desistencia": "Nunca apareceu\nFalta de comparência\nMudou de residência\nMudou de paróquia\nNão quer continuar",
}


# Motivo que acompanha cada pré-avaliação (linha do catecúmeno na turma)
MOTIVO_DA_AVALIACAO = {"Permanece": "motivo_permanencia", "Desistente": "motivo_desistencia"}


def limpar_motivos(linha):
    """Limpa os motivos que não correspondem à pré-avaliação actual. `linha` é um Document ou um dict."""
    actual = MOTIVO_DA_AVALIACAO.get(linha.get("pre_avaliacao") or "")
    for campo in MOTIVO_DA_AVALIACAO.values():
        if campo != actual:
            if isinstance(linha, dict):
                linha[campo] = None
            else:
                linha.set(campo, None)
    return linha


# Motivos de "Permanece" que parecem de quem desistiu, comparados sem acentos nem maiúsculas.
# A página Apuramento usa estas mesmas expressões no browser: só sintaxe comum a Python e JavaScript.
MOTIVO_DE_DESISTENTE = (
    r"(nunca|jamais) (mais |ca |se |ca se )*(aparec|compar|veio|vem|vei|vinha|particip|frequent|assist|esteve)"
    r"|nao (mais )?(apareceu|compareceu|veio)( mais)?$|desisti|abandon"
    r"|deixou de (vir|aparecer|comparecer|frequentar|participar)"
    r"|mudou(-se)? (de|da|para) (?!.*(turma|horario|fase|catequista))|nao quer (mais )?(continuar|vir)")
# Duvidosos: podem ser só muitas faltas
MOTIVO_TALVEZ_DESISTENTE = (
    r"falta de (comparencia|presenca)|nao (tem )?(aparec|comparec|frequent|vem|veio|vindo)|ausen|desaparec")


def parece_desistente(motivo):
    """O motivo de permanência é o de quem desistiu? "certa", "talvez" ou ""."""
    m = re.sub(r"\s+", " ", _sem_acentos(motivo)).strip(" .;,!")
    if re.search(MOTIVO_DE_DESISTENTE, m):
        return "certa"
    return "talvez" if re.search(MOTIVO_TALVEZ_DESISTENTE, m) else ""


def motivos_sugeridos(limite=12, minimo_usos=2):
    """Sugestões para o motivo da pauta, por pré-avaliação: {"Permanece": [...], "Desistente": [...]}.
    Primeiro a lista das Catequese Settings (pela ordem escrita), depois os motivos mais usados nas
    turmas (pelo menos `minimo_usos` vezes, para não sugerir gralhas). Sem repetidos, ignorando
    maiúsculas e acentos. O motivo continua a ser texto livre: isto só poupa a escrita."""
    def chave(t):
        return _sem_acentos(t).lower().strip(" .;,")

    out = {}
    for avaliacao, campo in MOTIVO_DA_AVALIACAO.items():
        lista, vistos = [], set()

        def juntar(t):
            t = (t or "").strip()
            if t and len(t) <= 80 and chave(t) not in vistos and len(lista) < limite:
                vistos.add(chave(t))
                lista.append(t)

        for linha in (definicao("motivos_" + campo.split("_", 1)[1]) or "").splitlines():
            juntar(linha)
        usados = frappe.db.sql(f"""
            SELECT TRIM(`{campo}`) AS m, COUNT(*) AS n FROM `tabTurma Catecumenos`
            WHERE pre_avaliacao = %s AND IFNULL(TRIM(`{campo}`), '') != ''
            GROUP BY TRIM(`{campo}`) HAVING COUNT(*) >= %s ORDER BY n DESC LIMIT 50""",
            (avaliacao, minimo_usos), as_dict=True)
        for u in usados:
            juntar(u.m)
        out[avaliacao] = lista
    return out


# Campos numéricos em que 0 significa "não preenchido" (o Frappe grava Int vazio como 0)
ZERO_E_VAZIO = {"tamanho_minimo", "tamanho_ideal", "tamanho_maximo", "link_validade_dias"}


def nome_com_serie(prefixo, ano_lectivo):
    """Nome no padrão {prefixo}-{AA}-{##}, ex.: Baptismo-26-01. AA vem do ano lectivo
    (não da data de criação); o contador é por prefixo e ano."""
    from frappe.model.naming import make_autoname
    from frappe.utils import nowdate

    ano = str(ano_lectivo or "")
    aa = ano[-2:] if ano.isdigit() else nowdate()[2:4]
    return make_autoname(f"{prefixo}-{aa}-.##")


def definicao(campo):
    """Valor de uma definição, com o padrão quando está vazia."""
    try:
        valor = frappe.get_cached_doc("Catequese Settings").get(campo)
    except frappe.DoesNotExistError:
        valor = None
    if valor in (None, "") or (campo in ZERO_E_VAZIO and not valor):
        return PADROES.get(campo)
    return valor


# ── Organizador das actividades do plano ──────────────────────────────────────

PAROQUIA = "Paróquia"
# Ordem de verificação: o mais abrangente primeiro
ORGANIZADORES_EXTERNOS = (
    ("Arquidiocese", "palavras_arquidiocese"),
    ("Vigararia", "palavras_vigararia"),
    ("Zona V", "palavras_zona"),
)


def _sem_acentos(texto):
    import unicodedata
    return unicodedata.normalize("NFD", str(texto or "")).encode("ascii", "ignore").decode().lower()


def classificar_organizador(*textos):
    """
    Organizador sugerido pelas palavras das Catequese Settings (separador Plano Anual),
    procuradas como palavras inteiras em actividade / tipologia / responsável.
    Devolve "Paróquia" quando nada corresponde.
    """
    import re

    alvo = " " + re.sub(r"[^a-z0-9]+", " ", _sem_acentos(" ".join(t or "" for t in textos))) + " "
    for organizador, campo in ORGANIZADORES_EXTERNOS:
        for palavra in str(definicao(campo) or "").split(","):
            p = re.sub(r"[^a-z0-9]+", " ", _sem_acentos(palavra)).strip()
            if p and f" {p} " in alvo:
                return organizador
    return PAROQUIA


def e_externa(organizador):
    return bool(organizador) and organizador != PAROQUIA


def _sem_acentos(texto):
    # NFKD também transforma º/ª em o/a
    return "".join(c for c in unicodedata.normalize("NFKD", texto or "") if not unicodedata.combining(c)).lower()


def ordem_fase(nome, ordem_definida=None):
    """Posição da fase no percurso da catequese, pelo nome (aceita nomes escritos de várias maneiras:
    sem acentos, 1º/1o, "Crisa", com ou sem "-"):
      1ª–5ª Fase · 1º–2º Ano de Aprofundamento · Pré-catecumenato · 1º–2º Ano de Catecumenato ·
      Iniciação de Adultos · Preparação para Baptismo (adultos) · Preparação para Crisma (adultos) ·
      1º–3º Ano de Crisma.
    Fases que não se reconhecem vêm no fim, pela "Ordem" da Fase e depois pelo nome."""
    n = _sem_acentos(nome)
    m = re.search(r"\d+", n)
    num = int(m.group()) if m else 0
    adultos = "adult" in n
    if re.search(r"\d+\s*[ao]?\s*fase", n):
        return 100 + num
    if "aprofund" in n:
        return 200 + num
    if re.search(r"\bpre[\s-]*catecumen", n):
        return 300
    if "catecumen" in n and not adultos:
        return 300 + num
    if adultos and "inicia" in n:
        return 400
    if adultos and re.search(r"bapt|batis|batiz", n):
        return 410
    if adultos and "cris" in n:
        return 420
    if "cris" in n:
        return 500 + num
    return 1000 + (cint(ordem_definida) or 999)


def ordenar_fases(nomes):
    """Os nomes das fases pela ordem do percurso (ver ordem_fase)."""
    definida = dict(frappe.get_all("Fase", fields=["name", "ordem"], as_list=True))
    return sorted(nomes, key=lambda f: (not f, ordem_fase(f, definida.get(f)), f or ""))


def mapa_ordem_fases():
    """{fase: posição} de todas as fases (para ordenar listas grandes sem repetir consultas)."""
    return {nome: ordem_fase(nome, ordem) for nome, ordem in frappe.get_all("Fase", fields=["name", "ordem"], as_list=True)}


def tamanhos_turma():
    return definicao("tamanho_minimo"), definicao("tamanho_ideal"), definicao("tamanho_maximo")


def ano_actual():
    """
    Ano lectivo actual: o definido nas Catequese Settings; senão o ano civil
    (se existir como Ano Lectivo); senão o mais recente que exista.
    """
    ano = definicao("ano_lectivo_actual")
    if ano:
        return ano
    civil = str(date.today().year)
    if frappe.db.exists("Ano Lectivo", civil):
        return civil
    anos = frappe.db.sql_list("SELECT name FROM `tabAno Lectivo` WHERE name <= %s ORDER BY name DESC LIMIT 1", civil)
    return anos[0] if anos else None


def ano_inscricoes():
    """Ano das novas inscrições: o "Ano das inscrições" das Catequese Settings (ex.: 2027 durante as
    inscrições do fim de 2026); senão o ano lectivo actual."""
    return definicao("ano_inscricoes") or ano_actual()


CAMPOS_VALOR_SACRAMENTO = ("valor_ofertorio", "valor_cracha", "valor_fotos", "valor_accao_gracas")


@frappe.whitelist()
def valores_sacramento(sacramento):
    """Valores por omissão de um sacramento (Catequese Settings › Sacramentos)."""
    for row in frappe.get_cached_doc("Catequese Settings").get("valores_sacramento") or []:
        if row.sacramento == sacramento:
            return {campo: row.get(campo) or 0 for campo in CAMPOS_VALOR_SACRAMENTO}
    return {}


@frappe.whitelist()
def get_ano_actual():
    return ano_actual()


def boot_session(bootinfo):
    """Disponibiliza as definições principais no browser (frappe.boot.catequese)."""
    if frappe.session.user == "Guest":
        return
    bootinfo.catequese = {
        "ano_actual": ano_actual(),
        "ano_inscricoes": ano_inscricoes(),
        "tamanho_minimo": definicao("tamanho_minimo"),
        "tamanho_ideal": definicao("tamanho_ideal"),
        "tamanho_maximo": definicao("tamanho_maximo"),
        "link_validade_dias": definicao("link_validade_dias"),
        "link_permite_editar": definicao("link_permite_editar"),
        # páginas da app: recebem o link "← Painel" (public/js/catequese_nav.js)
        "paginas": nomes_paginas(),
    }


def nomes_paginas():
    return frappe.get_all("Page", filters={"module": ["in", frappe.get_module_list("portal")]}, pluck="name")
