"""
Qualidade dos Dados — verificações de registos incompletos ou incoerentes
e correcções em massa para os casos simples.

Cada verificação é uma função registada com @verificacao: devolve as linhas
com problema (cada linha tem `name`, usado na selecção e na correcção).
Para acrescentar uma verificação basta escrever mais uma função.

Um alerta pode ser ignorado (DocType Alerta Ignorado). Volta a aparecer se mudar o que o causou:
as colunas da verificação em SITUACAO.
"""

import re
import unicodedata
from datetime import date, timedelta
from statistics import median

import frappe
from frappe import _
from frappe.utils import getdate

from portal.catequese.utils import PAROQUIA, ano_actual, classificar_organizador, definicao, e_externa, parece_desistente

LIMITE = 1000
AREAS = ["Catecúmenos", "Pauta", "Sacramentos", "Turmas", "Catequistas", "Plano"]
VIVOS = "c.status IN ('Activo', 'Pendente')"

VERIFICACOES = {}

# O que define cada alerta: se mudar, um alerta ignorado volta. Sem entrada: fica ignorado até o repor.
SITUACAO = {
    "cat_idade_errada": ["data_de_nascimento"],
    "cat_idade_invulgar": ["fase"],
    "cat_turma_divergente": ["turma", "turma_real"],
    "cat_fase_divergente": ["fase", "fase_da_turma"],
    "cat_varias_turmas": ["turmas"],
    "cat_turma_inactiva": ["turma"],
    "cat_fora_da_lista": ["turma"],
    "cat_nome_antigo_na_turma": ["nome_antigo"],
    "cat_saiu_mas_na_turma": ["estado_catecumeno"],
    "cat_contacto_invalido": ["contacto"],
    "cat_nomes_parecidos": ["parecido_com"],
    "pauta_talvez_desistente": ["motivo_permanencia"],
    "sac_ordem": ["baptismo", "eucaristia", "crisma"],
    "sac_sem_data": ["sem_data"],
    "sac_documentos_em_falta": ["falta"],
    "turma_sobrelotada": ["maximo"],
    "turma_sem_horario": ["dia", "hora", "local"],
    "turma_catequista_inactivo": ["catequista_inactivo"],
    "plano_externas_por_classificar": ["organizador_sugerido"],
    "plano_a_confirmar_proximas": ["data"],
}


def _assert_coordenador():
    if frappe.session.user == "Guest":
        frappe.throw(_("Não autenticado"), frappe.AuthenticationError)
    if not set(frappe.get_roles()) & {"System Manager", "Coordenador Catequese"}:
        frappe.throw(_("Sem permissão"), frappe.PermissionError)


def verificacao(chave, area, titulo, descricao, doctype, colunas, correccao=None, link=None, nome=None):
    """
    Regista uma verificação.
      correccao: {"campo": ..., "valores": [...]}  — escolher um valor
                 {"accao": ..., "rotulo": ...}      — acção fixa (ver ACCOES)
      link:      {"doctype": ..., "campo": ...}     — abrir outro registo que não o `name`
      nome:      campo mostrado na coluna "Nome" quando `name` é uma linha de tabela
    """
    def registar(fn):
        VERIFICACOES[chave] = {
            "area": area, "titulo": titulo, "descricao": descricao, "doctype": doctype,
            "colunas": colunas, "correccao": correccao, "link": link, "nome": nome, "fn": fn,
        }
        return fn
    return registar


def _sql(q, *args):
    # Sem parâmetros não se passa nada: o Frappe transforma None em (None,) e a query falha
    if args:
        return frappe.db.sql(q, args, as_dict=True)
    return frappe.db.sql(q, as_dict=True)


def _norm(s):
    s = unicodedata.normalize("NFD", str(s or "")).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", s).strip().lower()


def _idade(nasc, hoje=None):
    nasc, hoje = getdate(nasc), hoje or date.today()
    return hoje.year - nasc.year - ((hoje.month, hoje.day) < (nasc.month, nasc.day))


def _turmas_activas():
    return {t.name: t for t in _sql("SELECT name, fase, ano_lectivo FROM `tabTurma` WHERE status = 'Activo'")}


# ═════════════════════════════════════════════════════════════════════════════
# Catecúmenos
# ═════════════════════════════════════════════════════════════════════════════

@verificacao("cat_sem_comunidade", "Catecúmenos", "Sem comunidade",
             "Activos ou pendentes sem comunidade (Assunção / Santa Ana) definida.",
             "Catecumeno", ["turma", "fase", "status"],
             {"campo": "comunidade", "valores": ["Assunção", "Santa Ana"]})
def _cat_sem_comunidade():
    return _sql(f"SELECT c.name, c.turma, c.fase, c.status FROM `tabCatecumeno` c "
                f"WHERE {VIVOS} AND IFNULL(c.comunidade, '') = '' ORDER BY c.name")


@verificacao("cat_sem_sexo", "Catecúmenos", "Sem sexo", "Activos ou pendentes sem sexo indicado.",
             "Catecumeno", ["turma", "fase", "idade"],
             {"campo": "sexo", "valores": ["Feminino", "Masculino"], "por_linha": True})
def _cat_sem_sexo():
    return _sql(f"SELECT c.name, c.turma, c.fase, c.idade FROM `tabCatecumeno` c "
                f"WHERE {VIVOS} AND IFNULL(c.sexo, '') = '' ORDER BY c.turma, c.name")


@verificacao("cat_sem_nascimento", "Catecúmenos", "Sem data de nascimento",
             "Activos ou pendentes sem data de nascimento (a idade não é calculada).",
             "Catecumeno", ["turma", "encarregado", "contacto"])
def _cat_sem_nascimento():
    return _sql(f"SELECT c.name, c.turma, c.encarregado, c.contacto FROM `tabCatecumeno` c "
                f"WHERE {VIVOS} AND c.data_de_nascimento IS NULL ORDER BY c.turma, c.name")


@verificacao("cat_idade_errada", "Catecúmenos", "Idade não bate com a data de nascimento",
             "A idade guardada é diferente da calculada pela data de nascimento.",
             "Catecumeno", ["data_de_nascimento", "idade", "idade_certa"],
             {"accao": "recalcular_idade", "rotulo": "Recalcular a idade"})
def _cat_idade_errada():
    out = []
    for c in _sql(f"SELECT c.name, c.data_de_nascimento, c.idade FROM `tabCatecumeno` c "
                  f"WHERE {VIVOS} AND c.data_de_nascimento IS NOT NULL ORDER BY c.name"):
        certa = _idade(c.data_de_nascimento)
        if c.idade != certa:
            c.idade_certa = certa
            out.append(c)
    return out


@verificacao("cat_idade_invulgar", "Catecúmenos", "Idade invulgar para a fase",
             "Idade a 4 ou mais anos da idade típica (mediana) da fase. Fases de adultos não são verificadas.",
             "Catecumeno", ["turma", "fase", "idade", "idade_tipica"])
def _cat_idade_invulgar():
    turmas = _turmas_activas()
    linhas = [c for c in _sql("SELECT c.name, c.turma, c.fase, c.idade FROM `tabCatecumeno` c "
                              "WHERE c.status = 'Activo' AND c.idade > 0") if c.turma in turmas]
    por_fase = {}
    for c in linhas:
        por_fase.setdefault(c.fase, []).append(c.idade)
    out = []
    for c in linhas:
        if not c.fase or "adult" in _norm(c.fase) or len(por_fase[c.fase]) < 5:
            continue
        tipica = median(por_fase[c.fase])
        if abs(c.idade - tipica) >= 4:
            c.idade_tipica = int(tipica)
            out.append(c)
    return sorted(out, key=lambda c: (c.fase, c.name))


@verificacao("cat_activo_sem_turma", "Catecúmenos", "Activos sem turma",
             "Estado Activo mas sem turma. Normalmente deviam estar Pendentes (à espera de turma).",
             "Catecumeno", ["fase", "comunidade"],
             {"campo": "status", "valores": ["Pendente", "Inactivo"]})
def _cat_activo_sem_turma():
    return _sql("SELECT c.name, c.fase, c.comunidade FROM `tabCatecumeno` c "
                "WHERE c.status = 'Activo' AND IFNULL(c.turma, '') = '' ORDER BY c.name")


# Linha da turma que conta (quem saiu ou foi crismado fica como "Inativo"/"Desistente" no histórico)
_LINHA_ACTIVA = "LOWER(IFNULL(tc.estado, '')) NOT IN ('inativo', 'inactivo', 'desistente')"


@verificacao("cat_turma_divergente","Catecúmenos", "Turma do registo diferente da turma real",
             "Está na lista de uma turma activa, mas o registo aponta para outra turma.",
             "Catecumeno", ["turma", "turma_real"],
             {"accao": "alinhar_turma", "rotulo": "Alinhar registo com a turma real"})
def _cat_turma_divergente():
    # Só quem está a fazer catequese: os crismados (e quem saiu) ficam na lista como "Inativo",
    # para o histórico, e o registo já não tem turma — isso está certo.
    return _sql(f"""
        SELECT c.name, c.turma, MIN(t.name) AS turma_real FROM `tabCatecumeno` c
        JOIN `tabTurma Catecumenos` tc ON tc.catecumeno = c.name AND tc.parenttype = 'Turma'
        JOIN `tabTurma` t ON t.name = tc.parent AND t.status = 'Activo'
        WHERE c.status IN ('Activo', 'Pendente') AND {_LINHA_ACTIVA}
        GROUP BY c.name, c.turma
        HAVING COUNT(DISTINCT t.name) = 1 AND IFNULL(c.turma, '') != MIN(t.name)
        ORDER BY c.name""")


@verificacao("cat_fase_divergente", "Catecúmenos", "Fase diferente da fase da turma",
             "O catecúmeno está numa turma de outra fase.",
             "Catecumeno", ["turma", "fase", "fase_da_turma"],
             {"accao": "alinhar_fase", "rotulo": "Usar a fase da turma"})
def _cat_fase_divergente():
    return _sql("""
        SELECT c.name, c.turma, c.fase, t.fase AS fase_da_turma FROM `tabCatecumeno` c
        JOIN `tabTurma` t ON t.name = c.turma AND t.status = 'Activo'
        WHERE c.status = 'Activo' AND IFNULL(c.fase, '') != IFNULL(t.fase, '')
        ORDER BY c.turma, c.name""")


@verificacao("cat_varias_turmas", "Catecúmenos", "Em várias turmas activas",
             "O mesmo catecúmeno aparece na lista de mais de uma turma activa.",
             "Catecumeno", ["turmas"])
def _cat_varias_turmas():
    return _sql(f"""
        SELECT c.name, GROUP_CONCAT(DISTINCT t.name ORDER BY t.name SEPARATOR ', ') AS turmas
        FROM `tabCatecumeno` c
        JOIN `tabTurma Catecumenos` tc ON tc.catecumeno = c.name AND tc.parenttype = 'Turma'
        JOIN `tabTurma` t ON t.name = tc.parent AND t.status = 'Activo'
        WHERE c.status IN ('Activo', 'Pendente') AND {_LINHA_ACTIVA}
        GROUP BY c.name HAVING COUNT(DISTINCT t.name) > 1 ORDER BY c.name""")


@verificacao("cat_turma_inactiva", "Catecúmenos", "Activos presos numa turma inactiva",
             "O registo aponta para uma turma já encerrada (ex.: ficaram de fora de um apuramento antigo). "
             "A correcção põe-nos à espera de turma (Pendente, sem turma, mesma fase): depois aloque-os em "
             "\"Alocar Turma\" no catecúmeno ou na Alocação em Massa.",
             "Catecumeno", ["turma", "fase", "ano_da_turma"],
             {"accao": "libertar_da_turma", "rotulo": "Pôr à espera de turma (Pendente)"})
def _cat_turma_inactiva():
    return _sql("""
        SELECT c.name, c.turma, c.fase, t.ano_lectivo AS ano_da_turma FROM `tabCatecumeno` c
        JOIN `tabTurma` t ON t.name = c.turma
        WHERE c.status IN ('Activo', 'Pendente') AND t.status != 'Activo' ORDER BY c.turma, c.name""")


@verificacao("cat_fora_da_lista", "Catecúmenos", "Fora da lista da sua turma",
             "O registo diz que está numa turma activa, mas a lista dessa turma não o tem "
             "(o catequista não o vê e o apuramento deixava-o de fora).",
             "Catecumeno", ["turma", "fase"],
             {"accao": "acrescentar_a_turma", "rotulo": "Acrescentar à lista da turma"})
def _cat_fora_da_lista():
    return _sql("""
        SELECT c.name, c.turma, c.fase FROM `tabCatecumeno` c
        JOIN `tabTurma` t ON t.name = c.turma AND t.status = 'Activo'
        WHERE c.status IN ('Activo', 'Pendente') AND NOT EXISTS (
            SELECT 1 FROM `tabTurma Catecumenos` tc
            WHERE tc.parent = c.turma AND tc.parenttype = 'Turma' AND tc.catecumeno = c.name)
        ORDER BY c.turma, c.name""")


def _parecido(nome, candidatos):
    """O candidato com nome quase igual a `nome`, se houver um só claramente melhor (senão None)."""
    import difflib
    alvo = _norm(nome)
    notas = sorted(((difflib.SequenceMatcher(None, alvo, _norm(c)).ratio(), c) for c in candidatos), reverse=True)
    if notas and notas[0][0] >= 0.85 and (len(notas) == 1 or notas[0][0] - notas[1][0] >= 0.05):
        return notas[0][1]
    return None


@verificacao("cat_nome_antigo_na_turma", "Catecúmenos", "Nome antigo na lista da turma",
             "A lista da turma tem um nome que já não existe como catecúmeno (ex.: o nome foi corrigido "
             "depois). Ao abrir a linha o nome desaparece e o catequista não vê o catecúmeno. A correcção "
             "troca pelo nome sugerido (ou retira a linha, se esse nome já estiver na turma). "
             "Sem sugestão: corrija à mão na turma.",
             "Turma Catecumenos", ["turma", "nome_antigo", "sugestao"],
             {"accao": "corrigir_nome_antigo", "rotulo": "Usar o nome sugerido"},
             link={"doctype": "Turma", "campo": "turma"}, nome="nome_antigo")
def _cat_nome_antigo_na_turma():
    linhas = _sql("""
        SELECT tc.name, tc.parent AS turma, tc.catecumeno AS nome_antigo FROM `tabTurma Catecumenos` tc
        LEFT JOIN `tabCatecumeno` c ON c.name = tc.catecumeno
        WHERE tc.parenttype = 'Turma' AND IFNULL(tc.catecumeno, '') != '' AND c.name IS NULL
        ORDER BY tc.parent, tc.catecumeno""")
    if not linhas:
        return []
    todos = _sql("SELECT name, turma FROM `tabCatecumeno`")
    por_turma = {}
    for c in todos:
        por_turma.setdefault(c.turma, []).append(c.name)
    nomes = [c.name for c in todos]
    for l in linhas:
        # primeiro entre quem diz estar nesta turma; depois entre todos
        l.sugestao = _parecido(l.nome_antigo, por_turma.get(l.turma, [])) or _parecido(l.nome_antigo, nomes) or ""
    return linhas


@verificacao("cat_saiu_mas_na_turma", "Catecúmenos", "Saíram, mas continuam na lista da turma",
             "Estado Inactivo, Transferido ou Crismado mas ainda listados como activos numa turma activa.",
             "Turma Catecumenos", ["estado_catecumeno", "turma"],
             {"accao": "inativar_na_turma", "rotulo": "Marcar como Inativo na turma"},
             link={"doctype": "Catecumeno", "campo": "catecumeno"}, nome="catecumeno")
def _cat_saiu_mas_na_turma():
    # `name` é a linha da turma (a correcção actua sobre ela)
    return _sql("""
        SELECT tc.name, tc.catecumeno, c.status AS estado_catecumeno, t.name AS turma
        FROM `tabTurma Catecumenos` tc
        JOIN `tabTurma` t ON t.name = tc.parent AND tc.parenttype = 'Turma' AND t.status = 'Activo'
        JOIN `tabCatecumeno` c ON c.name = tc.catecumeno
        WHERE c.status IN ('Inactivo', 'Transferido', 'Crismado') AND IFNULL(tc.estado, '') != 'Inativo'
        ORDER BY t.name, tc.catecumeno""")


@verificacao("cat_sem_encarregado", "Catecúmenos", "Sem encarregado ou sem contacto",
             "Activos sem nome do encarregado ou sem número de contacto.",
             "Catecumeno", ["turma", "encarregado", "contacto"])
def _cat_sem_encarregado():
    return _sql("SELECT c.name, c.turma, c.encarregado, c.contacto FROM `tabCatecumeno` c "
                "WHERE c.status = 'Activo' AND (IFNULL(c.encarregado, '') = '' OR IFNULL(c.contacto, '') = '') "
                "ORDER BY c.turma, c.name")


def _contacto_invalido(numero):
    """Válido: um número móvel de Moçambique (8x xxx xxxx), com ou sem +258."""
    for parte in re.split(r"[/,;|]| e ", str(numero or "")):
        d = re.sub(r"\D", "", parte)
        if d.startswith("258"):
            d = d[3:]
        if d and not re.fullmatch(r"8[2-7]\d{7}", d):
            return True
    return False


@verificacao("cat_contacto_invalido", "Catecúmenos", "Contacto com formato estranho",
             "O número não parece um telemóvel de Moçambique (9 dígitos começados por 82–87).",
             "Catecumeno", ["turma", "encarregado", "contacto"])
def _cat_contacto_invalido():
    return [c for c in _sql("SELECT c.name, c.turma, c.encarregado, c.contacto FROM `tabCatecumeno` c "
                            "WHERE c.status = 'Activo' AND IFNULL(c.contacto, '') != '' ORDER BY c.turma, c.name")
            if _contacto_invalido(c.contacto)]


@verificacao("cat_nomes_parecidos", "Catecúmenos", "Nomes muito parecidos (possíveis duplicados)",
             "Nomes iguais quando se ignoram acentos, maiúsculas e espaços a mais.",
             "Catecumeno", ["parecido_com", "status", "turma"])
def _cat_nomes_parecidos():
    grupos = {}
    for c in _sql("SELECT c.name, c.status, c.turma FROM `tabCatecumeno` c"):
        grupos.setdefault(_norm(c.name), []).append(c)
    out = []
    for lista in grupos.values():
        if len(lista) > 1:
            for c in lista:
                c.parecido_com = ", ".join(x.name for x in lista if x.name != c.name)
                out.append(c)
    return sorted(out, key=lambda c: _norm(c.name))


@verificacao("cat_pendente_antigo", "Catecúmenos", "Pendentes há mais de 60 dias",
             "Pré-inscrições ainda sem turma, criadas há mais de 60 dias.",
             "Catecumeno", ["fase", "criado_em", "contacto"])
def _cat_pendente_antigo():
    limite = date.today() - timedelta(days=60)
    return _sql("SELECT c.name, c.fase, DATE(c.creation) AS criado_em, c.contacto FROM `tabCatecumeno` c "
                "WHERE c.status = 'Pendente' AND DATE(c.creation) < %s ORDER BY c.creation", limite)


# ═════════════════════════════════════════════════════════════════════════════
# Pauta (ano actual)
# ═════════════════════════════════════════════════════════════════════════════

def _pauta(lista):
    """Linhas da página Pauta ("avaliados" ou "por_avaliar") das turmas activas ainda por apurar.
    `name` é a linha da turma (a correcção actua sobre ela)."""
    from portal.catequese.page.pauta.pauta import dados
    d = dados()
    abertas = {t["name"] for t in d["turmas"] if t["status"] == "Activo" and not t["apuramento"]}
    return [frappe._dict(l, name=l.linha) for l in d[lista] if l.turma in abertas]


@verificacao("pauta_talvez_desistente", "Pauta", "Permanece, mas o motivo é de desistente",
             "O catequista marcou Permanece, mas o motivo diz que nunca apareceu, desistiu, mudou de paróquia, etc. "
             "A correcção marca Desistente com o mesmo motivo; ao apurar, ficam inactivos. "
             "\"A confirmar\": pode ser só muitas faltas.",
             "Turma Catecumenos", ["motivo_permanencia", "indicio", "turma", "catequista"],
             {"accao": "passar_a_desistente", "rotulo": "Marcar Desistente (mesmo motivo)"},
             link={"doctype": "Catecumeno", "campo": "catecumeno"}, nome="catecumeno")
def _pauta_talvez_desistente():
    out = []
    for l in _pauta("avaliados"):
        if l.pre_avaliacao != "Permanece" or l.estado == "Inativo" or l.status not in ("Activo", "Pendente"):
            continue
        indicio = parece_desistente(l.motivo_permanencia)
        if indicio:
            l.indicio = "Claro" if indicio == "certa" else "A confirmar"
            out.append(l)
    return sorted(out, key=lambda l: (l.indicio != "Claro", l.turma, l.catecumeno))


@verificacao("pauta_sem_resultado", "Pauta", "Sem pauta",
             "Ainda sem Transita, Permanece ou Desistente, em turmas activas do ano actual por apurar. "
             "Não inclui a fase do Crisma, que não tem pauta. O motivo pode ser escrito depois, na página Turmas.",
             "Turma Catecumenos", ["turma", "fase", "catequista"],
             {"campo": "pre_avaliacao", "valores": ["Transita", "Permanece", "Desistente"], "por_linha": True},
             link={"doctype": "Catecumeno", "campo": "catecumeno"}, nome="catecumeno")
def _pauta_sem_resultado():
    return sorted(_pauta("por_avaliar"), key=lambda l: (l.turma, l.catecumeno))


# ═════════════════════════════════════════════════════════════════════════════
# Sacramentos
# ═════════════════════════════════════════════════════════════════════════════

@verificacao("sac_ordem", "Sacramentos", "Sacramentos fora de ordem",
             "Eucaristia sem Baptismo, ou Crisma sem Baptismo/Eucaristia.",
             "Catecumeno", ["baptismo", "eucaristia", "crisma"],
             {"accao": "marcar_anteriores", "rotulo": "Marcar os sacramentos anteriores"})
def _sac_ordem():
    return _sql("SELECT c.name, c.baptismo, c.eucaristia, c.crisma FROM `tabCatecumeno` c "
                "WHERE (c.eucaristia = 1 AND c.baptismo = 0) "
                "OR (c.crisma = 1 AND (c.baptismo = 0 OR c.eucaristia = 0)) ORDER BY c.name")


@verificacao("sac_crismado_sem_crisma", "Sacramentos", "Estado Crismado sem Crisma marcado",
             "O estado diz Crismado mas o Crisma não está assinalado.",
             "Catecumeno", ["data_do_crisma"],
             {"accao": "marcar_crisma", "rotulo": "Marcar o Crisma"})
def _sac_crismado_sem_crisma():
    return _sql("SELECT c.name, c.data_do_crisma FROM `tabCatecumeno` c "
                "WHERE c.status = 'Crismado' AND IFNULL(c.crisma, 0) = 0 ORDER BY c.name")


@verificacao("sac_livro_sem_baptismo", "Sacramentos", "No Livro de Baptismo mas não marcados como baptizados",
             "Têm registo no Livro de Baptismo, mas o catecúmeno não tem o Baptismo assinalado.",
             "Catecumeno", ["data_do_livro", "ano"],
             {"accao": "baptismo_do_livro", "rotulo": "Marcar baptizado (data do Livro)"})
def _sac_livro_sem_baptismo():
    return _sql("""
        SELECT c.name, l.data_do_baptismo AS data_do_livro, l.ano FROM `tabCatecumeno` c
        JOIN `tabLivro de Baptismo` l ON l.catecumeno = c.name
        WHERE IFNULL(c.baptismo, 0) = 0 ORDER BY c.name""")


@verificacao("sac_livro_sem_eucaristia", "Sacramentos", "No Livro de 1ª Comunhão mas sem a Eucaristia marcada",
             "Têm registo no Livro de Primeira Comunhão, mas o catecúmeno não tem a Eucaristia assinalada.",
             "Catecumeno", ["data_do_livro", "ano"],
             {"accao": "eucaristia_do_livro", "rotulo": "Marcar Eucaristia (data do Livro)"})
def _sac_livro_sem_eucaristia():
    return _sql("""
        SELECT c.name, l.data_da_comunhao AS data_do_livro, l.ano FROM `tabCatecumeno` c
        JOIN `tabLivro de Primeira Comunhao` l ON l.catecumeno = c.name
        WHERE IFNULL(c.eucaristia, 0) = 0 ORDER BY c.name""")


@verificacao("sac_livro_sem_crisma", "Sacramentos", "No Livro de Crisma mas sem o Crisma marcado",
             "Têm registo no Livro de Crisma, mas o catecúmeno não tem o Crisma assinalado.",
             "Catecumeno", ["data_do_livro", "ano"],
             {"accao": "crisma_do_livro", "rotulo": "Marcar Crisma (data do Livro)"})
def _sac_livro_sem_crisma():
    return _sql("""
        SELECT c.name, l.data_do_crisma AS data_do_livro, l.ano FROM `tabCatecumeno` c
        JOIN `tabLivro de Crisma` l ON l.catecumeno = c.name
        WHERE IFNULL(c.crisma, 0) = 0 ORDER BY c.name""")


@verificacao("sac_sem_data", "Sacramentos", "Sacramento marcado sem data",
             "O sacramento está assinalado mas a data está vazia.",
             "Catecumeno", ["sem_data"])
def _sac_sem_data():
    out = []
    for c in _sql("SELECT c.name, c.baptismo, c.data_do_baptismo, c.eucaristia, c.data_da_eucaristia, "
                  "c.crisma, c.data_do_crisma FROM `tabCatecumeno` c "
                  "WHERE (c.baptismo = 1 AND c.data_do_baptismo IS NULL) "
                  "OR (c.eucaristia = 1 AND c.data_da_eucaristia IS NULL) "
                  "OR (c.crisma = 1 AND c.data_do_crisma IS NULL) ORDER BY c.name"):
        falta = [s for s, ok, d in (("Baptismo", c.baptismo, c.data_do_baptismo),
                                    ("Eucaristia", c.eucaristia, c.data_da_eucaristia),
                                    ("Crisma", c.crisma, c.data_do_crisma)) if ok and not d]
        out.append(frappe._dict(name=c.name, sem_data=", ".join(falta)))
    return out


@verificacao("sac_documentos_em_falta", "Sacramentos", "Candidatos sem documentos (ano actual)",
             "Candidatos de Preparações do ano actual sem a ficha ou sem os documentos dos padrinhos.",
             "Candidatos ao Sacramento Table", ["preparacao", "falta"],
             link={"doctype": "Preparacao do Sacramento", "campo": "preparacao"}, nome="catecumeno")
def _sac_documentos_em_falta():
    out = []
    for r in _sql("""
        SELECT cs.name, IFNULL(cs.catecumeno, cs.nome_completo) AS catecumeno, p.name AS preparacao,
               cs.ficha, cs.documentos_padrinhos
        FROM `tabCandidatos ao Sacramento Table` cs
        JOIN `tabPreparacao do Sacramento` p ON p.name = cs.parent AND p.docstatus < 2
        WHERE p.ano_lectivo = %s AND (IFNULL(cs.ficha, 0) = 0 OR IFNULL(cs.documentos_padrinhos, 0) = 0)
          AND IFNULL(cs.situacao, '') != 'Não vai receber'
        ORDER BY p.name, cs.catecumeno""", ano_actual()):
        r.falta = ", ".join(x for x, ok in (("ficha", r.ficha), ("docs. padrinhos", r.documentos_padrinhos)) if not ok)
        out.append(r)
    return out


# ═════════════════════════════════════════════════════════════════════════════
# Turmas
# ═════════════════════════════════════════════════════════════════════════════

@verificacao("turma_ano_anterior", "Turmas", "Activas de anos anteriores",
             "Turmas ainda activas cujo ano lectivo já não é o actual.",
             "Turma", ["fase", "ano_lectivo", "catecumenos"],
             {"accao": "inactivar_turma", "rotulo": "Tornar inactivas"})
def _turma_ano_anterior():
    ano = ano_actual()
    if not ano:
        return []
    return _sql("""
        SELECT t.name, t.fase, t.ano_lectivo,
               (SELECT COUNT(*) FROM `tabTurma Catecumenos` tc WHERE tc.parent = t.name) AS catecumenos
        FROM `tabTurma` t WHERE t.status = 'Activo' AND t.ano_lectivo < %s ORDER BY t.name""", ano)


@verificacao("turma_vazia", "Turmas", "Activas sem catecúmenos",
             "Turmas activas sem nenhum catecúmeno activo na lista.",
             "Turma", ["fase", "ano_lectivo"],
             {"accao": "inactivar_turma", "rotulo": "Tornar inactivas"})
def _turma_vazia():
    return _sql("""
        SELECT t.name, t.fase, t.ano_lectivo FROM `tabTurma` t
        WHERE t.status = 'Activo' AND NOT EXISTS (
            SELECT 1 FROM `tabTurma Catecumenos` tc
            WHERE tc.parent = t.name AND IFNULL(tc.estado, '') != 'Inativo')
        ORDER BY t.name""")


@verificacao("turma_sobrelotada", "Turmas", "Acima do tamanho máximo",
             "Turmas activas com mais catecúmenos activos do que o máximo das Catequese Settings.",
             "Turma", ["fase", "catecumenos", "maximo"])
def _turma_sobrelotada():
    maximo = int(definicao("tamanho_maximo"))
    return _sql("""
        SELECT t.name, t.fase, COUNT(tc.name) AS catecumenos, %s AS maximo FROM `tabTurma` t
        JOIN `tabTurma Catecumenos` tc ON tc.parent = t.name AND IFNULL(tc.estado, '') != 'Inativo'
        WHERE t.status = 'Activo' GROUP BY t.name, t.fase HAVING COUNT(tc.name) > %s
        ORDER BY catecumenos DESC""", maximo, maximo)


@verificacao("turma_sem_horario", "Turmas", "Sem dia, hora ou local",
             "Turmas activas sem dia, hora ou local definidos.",
             "Turma", ["fase", "dia", "hora", "local"])
def _turma_sem_horario():
    return _sql("SELECT t.name, t.fase, t.dia, t.hora, t.local FROM `tabTurma` t WHERE t.status = 'Activo' "
                "AND (IFNULL(t.dia, '') = '' OR IFNULL(t.hora, '') = '' OR IFNULL(t.local, '') = '') ORDER BY t.name")


@verificacao("turma_sem_catequista", "Turmas", "Sem catequista",
             "Turmas activas sem catequista responsável atribuído.",
             "Turma", ["fase", "ano_lectivo", "catequistas"])
def _turma_sem_catequista():
    return _sql("SELECT t.name, t.fase, t.ano_lectivo, t.catequistas FROM `tabTurma` t "
                "WHERE t.status = 'Activo' AND IFNULL(t.catequista, '') = '' ORDER BY t.name")


@verificacao("turma_catequista_inactivo", "Turmas", "Catequista inactivo",
             "O catequista responsável ou o adjunto está marcado como Inactivo.",
             "Turma", ["fase", "catequista_inactivo"])
def _turma_catequista_inactivo():
    return _sql("""
        SELECT t.name, t.fase, q.name AS catequista_inactivo FROM `tabTurma` t
        JOIN `tabCatequista` q ON q.name IN (t.catequista, t.catequista_adj) AND q.status = 'Inactivo'
        WHERE t.status = 'Activo' ORDER BY t.name""")


# ═════════════════════════════════════════════════════════════════════════════
# Catequistas
# ═════════════════════════════════════════════════════════════════════════════

@verificacao("catequista_sem_estado", "Catequistas", "Sem estado", "Catequistas sem estado Activo/Inactivo.",
             "Catequista", ["contacto_1", "nucleo"],
             {"campo": "status", "valores": ["Activo", "Inactivo"]})
def _catequista_sem_estado():
    return _sql("SELECT name, contacto_1, nucleo FROM `tabCatequista` WHERE IFNULL(status, '') = '' ORDER BY name")


@verificacao("catequista_sem_contacto", "Catequistas", "Activos sem contacto",
             "Sem nenhum número de telefone registado.", "Catequista", ["nucleo", "email"])
def _catequista_sem_contacto():
    return _sql("SELECT name, nucleo, email FROM `tabCatequista` WHERE status = 'Activo' "
                "AND IFNULL(contacto_1, '') = '' AND IFNULL(contacto_2, '') = '' ORDER BY name")


@verificacao("catequista_sem_turma", "Catequistas", "Activos sem turma no ano actual",
             "Catequistas activos que não são responsáveis nem adjuntos de nenhuma turma activa do ano actual.",
             "Catequista", ["contacto_1", "nucleo"])
def _catequista_sem_turma():
    return _sql("""
        SELECT q.name, q.contacto_1, q.nucleo FROM `tabCatequista` q
        WHERE q.status = 'Activo' AND NOT EXISTS (
            SELECT 1 FROM `tabTurma` t WHERE t.status = 'Activo' AND t.ano_lectivo = %s
            AND q.name IN (t.catequista, t.catequista_adj))
        ORDER BY q.name""", ano_actual())


@verificacao("catequista_sem_acesso", "Catequistas", "Activos sem acesso ao portal",
             "Sem utilizador ligado: não conseguem entrar no Portal do Catequista.",
             "Catequista", ["contacto_1", "email"])
def _catequista_sem_acesso():
    return _sql("SELECT name, contacto_1, email FROM `tabCatequista` "
                "WHERE status = 'Activo' AND IFNULL(user, '') = '' ORDER BY name")


# ═════════════════════════════════════════════════════════════════════════════
# Plano anual
# ═════════════════════════════════════════════════════════════════════════════

@verificacao("plano_externas_por_classificar", "Plano", "Parecem de outro organizador, mas estão como da paróquia",
             "Pelas palavras das Catequese Settings (separador Plano Anual) estas actividades são da zona, "
             "vigararia ou arquidiocese. A correcção define o organizador e marca \"a confirmar\" as datas futuras.",
             "Actividade do Plano", ["ano_lectivo", "data", "organizador_sugerido"],
             {"accao": "classificar_organizador", "rotulo": "Definir o organizador sugerido"}, nome="actividade")
def _plano_externas_por_classificar():
    out = []
    for a in _sql("SELECT name, actividade, tipologia, orador, ano_lectivo, data FROM `tabActividade do Plano` "
                  "WHERE IFNULL(organizador, '') IN ('', %s) ORDER BY ano_lectivo DESC, data", PAROQUIA):
        sugerido = classificar_organizador(a.actividade, a.tipologia, a.orador)
        if e_externa(sugerido):
            a.organizador_sugerido = sugerido
            out.append(a)
    return out


@verificacao("plano_a_confirmar_proximas", "Plano", "Datas por confirmar nos próximos 30 dias",
             "Actividades com a data \"a confirmar\" que se aproximam. Confirme com o organizador e corrija a data "
             "no Plano Anual; depois marque-as como confirmadas.",
             "Actividade do Plano", ["data", "organizador", "local"],
             {"accao": "confirmar_data", "rotulo": "Marcar a data como confirmada"}, nome="actividade")
def _plano_a_confirmar_proximas():
    hoje = date.today()
    return _sql("SELECT name, actividade, data, organizador, local FROM `tabActividade do Plano` "
                "WHERE a_confirmar = 1 AND estado = 'Pendente' AND data BETWEEN %s AND %s ORDER BY data",
                hoje, hoje + timedelta(days=30))


# ═════════════════════════════════════════════════════════════════════════════
# Correcções (acções fixas)
# ═════════════════════════════════════════════════════════════════════════════

def _linhas(chave):
    return {r.name: r for r in VERIFICACOES[chave]["fn"]()}


def _alinhar_turma(nomes, chave):
    reais = _linhas(chave)
    n = 0
    for nome in nomes:
        if nome in reais:
            turma = reais[nome].turma_real
            frappe.db.set_value("Catecumeno", nome, {"turma": turma, "fase": frappe.db.get_value("Turma", turma, "fase")})
            n += 1
    return n


def _alinhar_fase(nomes, chave):
    linhas = _linhas(chave)
    for nome in nomes:
        if nome in linhas:
            frappe.db.set_value("Catecumeno", nome, "fase", linhas[nome].fase_da_turma)
    return len([n for n in nomes if n in linhas])


def _recalcular_idade(nomes, chave):
    n = 0
    for nome in nomes:
        nasc = frappe.db.get_value("Catecumeno", nome, "data_de_nascimento")
        if nasc:
            idade = _idade(nasc)
            frappe.db.set_value("Catecumeno", nome, "idade", idade)
            frappe.db.sql("UPDATE `tabTurma Catecumenos` SET idade = %s WHERE catecumeno = %s", (idade, nome))
            n += 1
    return n


def _libertar_da_turma(nomes, chave):
    """Presos numa turma encerrada → Pendentes sem turma (a turma antiga fica como histórico)."""
    linhas = _linhas(chave)
    for nome in nomes:
        if nome in linhas:
            frappe.db.set_value("Catecumeno", nome, {"turma": None, "status": "Pendente"})
    return len([n for n in nomes if n in linhas])


def _acrescentar_a_turma(nomes, chave):
    from portal.catequese.turma import adicionar_a_turma
    linhas = _linhas(chave)
    por_turma = {}
    for nome in nomes:
        if nome in linhas:
            por_turma.setdefault(linhas[nome].turma, []).append(frappe.get_doc("Catecumeno", nome))
    for turma, docs in por_turma.items():
        adicionar_a_turma(turma, docs)
    return sum(len(d) for d in por_turma.values())


def _corrigir_nome_antigo(nomes, chave):
    linhas = _linhas(chave)
    n = 0
    tocadas = set()
    for nome in nomes:
        l = linhas.get(nome)
        if not l or not l.sugestao:
            continue
        if frappe.db.exists("Turma Catecumenos", {"parent": l.turma, "parenttype": "Turma",
                                                  "catecumeno": l.sugestao}):
            frappe.db.delete("Turma Catecumenos", {"name": nome})   # o nome certo já lá está
        else:
            frappe.db.set_value("Turma Catecumenos", nome, "catecumeno", l.sugestao, update_modified=False)
        tocadas.add(l.turma)
        n += 1
    for t in tocadas:
        frappe.db.set_value("Turma", t, "modified", frappe.utils.now(), update_modified=False)
    return n


def _gravar_pauta(nomes, chave, valores):
    """Grava a pauta pelas regras da página Turmas. `valores`: função linha → {campo: valor}.
    Só mexe em quem ainda está na verificação (o catequista pode ter mudado a pauta entretanto)."""
    from portal.catequese.page.turmas.turmas import guardar_linhas
    linhas = _linhas(chave)
    por_turma = {}
    for nome in nomes:
        if nome in linhas:
            por_turma.setdefault(linhas[nome].turma, {})[nome] = valores(linhas[nome])
    for turma, alteracoes in por_turma.items():
        guardar_linhas(turma, alteracoes)
    return sum(len(a) for a in por_turma.values())


def _passar_a_desistente(nomes, chave):
    return _gravar_pauta(nomes, chave, lambda l: {"pre_avaliacao": "Desistente",
                                                  "motivo_desistencia": l.motivo_permanencia})


def _inativar_na_turma(nomes, chave):
    for nome in nomes:
        frappe.db.set_value("Turma Catecumenos", nome, "estado", "Inativo")
    return len(nomes)


def _marcar_anteriores(nomes, chave):
    for nome in nomes:
        c = frappe.db.get_value("Catecumeno", nome, ["eucaristia", "crisma"], as_dict=True)
        valores = {"baptismo": 1}
        if c.crisma:
            valores["eucaristia"] = 1
        frappe.db.set_value("Catecumeno", nome, valores)
    return len(nomes)


def _marcar_crisma(nomes, chave):
    for nome in nomes:
        frappe.db.set_value("Catecumeno", nome, {"crisma": 1, "baptismo": 1, "eucaristia": 1})
    return len(nomes)


def _do_livro(sacramento):
    """Acção "marcar o sacramento com a data do Livro" (e os sacramentos anteriores)."""
    def accao(nomes, chave):
        from portal.catequese.livros import marcar_catecumeno
        linhas = _linhas(chave)
        for nome in nomes:
            if nome in linhas:
                marcar_catecumeno(sacramento, nome, linhas[nome].data_do_livro)
        return len([n for n in nomes if n in linhas])
    return accao


def _inactivar_turma(nomes, chave):
    for nome in nomes:
        frappe.db.set_value("Turma", nome, "status", "Inactivo")
    return len(nomes)


def _classificar_organizador(nomes, chave):
    linhas = _linhas(chave)
    hoje = date.today()
    for nome in nomes:
        if nome in linhas:
            a = linhas[nome]
            valores = {"organizador": a.organizador_sugerido}
            if a.data and getdate(a.data) >= hoje:
                valores["a_confirmar"] = 1
            frappe.db.set_value("Actividade do Plano", nome, valores)
    return len([n for n in nomes if n in linhas])


def _confirmar_data(nomes, chave):
    for nome in nomes:
        frappe.db.set_value("Actividade do Plano", nome, "a_confirmar", 0)
    return len(nomes)


ACCOES = {
    "alinhar_turma": _alinhar_turma,
    "alinhar_fase": _alinhar_fase,
    "recalcular_idade": _recalcular_idade,
    "inativar_na_turma": _inativar_na_turma,
    "libertar_da_turma": _libertar_da_turma,
    "acrescentar_a_turma": _acrescentar_a_turma,
    "corrigir_nome_antigo": _corrigir_nome_antigo,
    "passar_a_desistente": _passar_a_desistente,
    "marcar_anteriores": _marcar_anteriores,
    "marcar_crisma": _marcar_crisma,
    "baptismo_do_livro": _do_livro("Baptismo"),
    "eucaristia_do_livro": _do_livro("Eucaristia"),
    "crisma_do_livro": _do_livro("Crisma"),
    "inactivar_turma": _inactivar_turma,
    "classificar_organizador": _classificar_organizador,
    "confirmar_data": _confirmar_data,
}


# ═════════════════════════════════════════════════════════════════════════════
# API da página
# ═════════════════════════════════════════════════════════════════════════════

def _meta(chave, total, ignorados=0):
    v = VERIFICACOES[chave]
    return {"chave": chave, "area": v["area"], "titulo": v["titulo"], "descricao": v["descricao"],
            "doctype": v["doctype"], "colunas": v["colunas"], "correccao": v["correccao"],
            "link": v["link"], "nome": v["nome"], "total": total, "ignorados": ignorados}


def _situacao(chave, linha):
    valores = [str(linha.get(c) or "") for c in SITUACAO.get(chave, [])]
    if chave == "catequista_sem_turma":
        valores.append(str(ano_actual() or ""))   # ignorado só neste ano
    return " · ".join(valores).strip()


def _ignorados(chave=None):
    """{(verificação, registo, situação): registo Alerta Ignorado}"""
    return {(i.verificacao, i.registo, (i.situacao or "").strip()): i for i in frappe.get_all(
        "Alerta Ignorado", filters={"verificacao": chave} if chave else {},
        fields=["name", "verificacao", "registo", "situacao", "owner", "creation"], limit_page_length=0)}


def separar(chave, ignorados=None):
    """(por rever, ignoradas): as linhas da verificação. `ignorados`: de _ignorados(), para várias seguidas."""
    ignorados = _ignorados(chave) if ignorados is None else ignorados
    rever, fora = [], []
    for linha in VERIFICACOES[chave]["fn"]():
        i = ignorados.get((chave, linha.name, _situacao(chave, linha)))
        if i:
            linha.ignorado_por, linha.ignorado_em = i.owner, i.creation
        (fora if i else rever).append(linha)
    return rever, fora


@frappe.whitelist()
def get_verificacoes():
    """Resumo: contagem por verificação, pela ordem das áreas."""
    _assert_coordenador()
    out = []
    ignorados = _ignorados()
    for area in AREAS:
        for chave, v in VERIFICACOES.items():
            if v["area"] == area:
                rever, fora = separar(chave, ignorados)
                out.append(_meta(chave, len(rever), len(fora)))
    return out


@frappe.whitelist()
def get_registos(chave, ignorados=0):
    """As linhas por rever, ou as que foram ignoradas (com quem e quando)."""
    _assert_coordenador()
    if chave not in VERIFICACOES:
        frappe.throw(_("Verificação desconhecida"))
    rever, fora = separar(chave)
    if not int(ignorados or 0):
        return rever[:LIMITE]
    nomes = {}
    for l in fora:
        if l.ignorado_por not in nomes:
            nomes[l.ignorado_por] = frappe.db.get_value("User", l.ignorado_por, "full_name") or l.ignorado_por
        l.ignorado_por = nomes[l.ignorado_por]
        l.ignorado_em = getdate(l.ignorado_em).strftime("%d-%m-%Y")
    return fora[:LIMITE]


@frappe.whitelist(methods=["POST"])
def ignorar(chave, nomes):
    """Deixa de mostrar estes alertas, enquanto a situação for a mesma."""
    _assert_coordenador()
    if chave not in VERIFICACOES:
        frappe.throw(_("Verificação desconhecida"))
    nomes = set(frappe.parse_json(nomes) or [])
    linhas = [l for l in separar(chave)[0] if l.name in nomes]
    for l in linhas:
        frappe.get_doc({
            "doctype": "Alerta Ignorado", "verificacao": chave, "registo": l.name,
            "registo_doctype": VERIFICACOES[chave]["doctype"], "situacao": _situacao(chave, l),
        }).insert(ignore_permissions=True)
    return len({l.name for l in linhas})


@frappe.whitelist(methods=["POST"])
def repor(chave, nomes):
    """Volta a mostrar alertas ignorados."""
    _assert_coordenador()
    nomes = frappe.parse_json(nomes) or []
    if nomes:
        frappe.db.delete("Alerta Ignorado", {"verificacao": chave, "registo": ["in", nomes]})
    return len(nomes)


@frappe.whitelist()
def corrigir(chave, nomes, valor=None):
    """Aplica a correcção da verificação aos registos indicados."""
    _assert_coordenador()
    meta = VERIFICACOES.get(chave)
    if not meta or not meta["correccao"]:
        frappe.throw(_("Esta verificação não tem correcção automática."))
    nomes = frappe.parse_json(nomes) or []
    corr = meta["correccao"]

    if corr.get("accao"):
        return ACCOES[corr["accao"]](nomes, chave)

    if valor not in corr["valores"]:
        frappe.throw(_("Valor inválido: {0}").format(valor))

    if corr["campo"] == "pre_avaliacao":
        return _gravar_pauta(nomes, chave, lambda l: {"pre_avaliacao": valor})

    if meta["doctype"] == "Catequista":
        # Gravar o documento: fica no histórico (data de inactivação para o relatório)
        for nome in nomes:
            doc = frappe.get_doc("Catequista", nome)
            doc.set(corr["campo"], valor)
            doc.save(ignore_permissions=True)
        return len(nomes)

    for nome in nomes:
        frappe.db.set_value("Catecumeno", nome, corr["campo"], valor)
    if corr["campo"] == "sexo" and nomes:
        # manter as listas das turmas e das candidaturas coerentes
        frappe.db.sql("UPDATE `tabTurma Catecumenos` SET sexo = %s WHERE catecumeno IN %s", (valor, tuple(nomes)))
        frappe.db.sql("UPDATE `tabCandidatos ao Sacramento Table` SET sexo = %s WHERE catecumeno IN %s",
                      (valor, tuple(nomes)))
    return len(nomes)
