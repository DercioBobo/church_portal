"""
Ficha de inscrição preenchida pela própria família (página /inscricao), normalmente na recepção:
no telemóvel dela, pelo código QR, ou no nosso ("modo balcão").

- Só RECEBE dados: cria Inscrições em rascunho (campo `online`). Nunca mostra nada do que já existe,
  nem diz se um nome já cá está — quem vê os repetidos é a coordenação (página Recepção de Inscrições).
- Só funciona com "Ficha online aberta" (Catequese Settings), que se liga e desliga nessa página.
- A fase é só sugerida (pela idade, ou pela que frequentava): quem decide é a coordenação, ao confirmar.
- Um envio pode trazer vários irmãos: ou entram todos ou nenhum.
"""

import re
import unicodedata
from datetime import date

import frappe
from frappe import _
from frappe.rate_limiter import rate_limit
from frappe.utils import cint, date_diff, getdate, today

from portal.catequese.inscricao_utils import buscar_fase_por_idade, sugerir_proxima_fase
from portal.catequese.utils import ano_inscricoes, definicao, ordenar_fases

MAX_PESSOAS = 8
PARTICULAS = {"de", "da", "do", "das", "dos", "e"}


def aberta():
    return bool(cint(definicao("inscricao_online_aberta")))


def config():
    """O que a página pública precisa de saber (nada de dados pessoais)."""
    return {
        "aberta": aberta(),
        "ano": ano_inscricoes(),
        "paroquia": definicao("paroquia"),
        "mensagem": definicao("inscricao_online_mensagem"),
        "fases": ordenar_fases(frappe.get_all("Fase", pluck="name")) if aberta() else [],
        "max": MAX_PESSOAS,
    }


# O limite é por ligação à internet; na recepção toda a gente pode estar no mesmo Wi-Fi, por isso é folgado.
@frappe.whitelist(allow_guest=True, methods=["POST"])
@rate_limit(limit=120, seconds=60 * 60)
def enviar(dados, envio=None):
    """`envio`: código do envio. Se a rede falhar e a família tocar outra vez em Enviar, não se repete."""
    chave = f"inscricao_online:{envio}" if re.fullmatch(r"[\w-]{16,64}", str(envio or "")) else None
    if chave:
        feito = frappe.cache().get_value(chave)
        if feito:
            return feito
    resposta = registar(frappe.parse_json(dados))
    if chave:
        frappe.cache().set_value(chave, resposta, expires_in_sec=6 * 60 * 60)
    return resposta


def registar(dados):
    if not aberta():
        frappe.throw(_("As inscrições estão fechadas neste momento. Fale com a coordenação da catequese."))
    dados = dados if isinstance(dados, dict) else {}
    pessoas = dados.get("pessoas")
    if (not isinstance(pessoas, list) or not 1 <= len(pessoas) <= MAX_PESSOAS
            or not all(isinstance(p, dict) for p in pessoas)):
        frappe.throw(_("Preencha a ficha de pelo menos uma pessoa (no máximo {0}).").format(MAX_PESSOAS))
    para_mim = bool(dados.get("para_mim"))
    if para_mim and len(pessoas) > 1:
        frappe.throw(_("Preencha uma ficha por adulto."))
    familia = dados.get("familia")
    comum = _familia(familia if isinstance(familia, dict) else {}, para_mim)

    nomes, feitas = set(), []
    for p in pessoas:
        valores = _pessoa(p)
        if valores["nome_completo"].lower() in nomes:
            frappe.throw(_("{0} está repetido nesta ficha.").format(valores["nome_completo"]))
        nomes.add(valores["nome_completo"].lower())
        doc = frappe.get_doc({"doctype": "Inscricao", "online": 1, "data": today(), **comum, **valores})
        doc.flags.ignore_permissions = True
        doc.flags.ignore_mandatory = True   # a fase pode ficar por decidir
        doc.insert()
        feitas.append({"numero": doc.name, "nome": doc.nome_completo})
    return {"inscricoes": feitas}


# ── Limpeza e validação ───────────────────────────────────────────────────────

def _texto(valor, maximo=140):
    # NFC: há telemóveis que mandam "ã" como duas letras (a + til), e o nome ficava diferente do nosso
    valor = unicodedata.normalize("NFC", str(valor or ""))
    return re.sub(r"\s+", " ", re.sub(r"[<>\x00-\x1f]", " ", valor)).strip()[:maximo]


def arranjar_nome(valor):
    """Espaços a mais fora; escrito TODO em maiúsculas ou minúsculas passa a "Maria da Conceição"."""
    nome = _texto(valor)
    if nome and (nome.isupper() or nome.islower()):
        partes = [p if p in PARTICULAS and i else "-".join(x[:1].upper() + x[1:] for x in p.split("-"))
                  for i, p in enumerate(nome.lower().split(" "))]
        nome = " ".join(partes)
    return nome


def _nome(valor, rotulo, obrigatorio=True, completo=True):
    nome = arranjar_nome(valor)
    if not nome and not obrigatorio:
        return ""
    if (len(nome) < 3 or (completo and " " not in nome)
            or not re.fullmatch(r"[^\W\d_][^\d_,;:/\\\"%#?=]*", nome)):
        frappe.throw(_("{0}: escreva o nome completo, só com letras.").format(rotulo))
    return nome


def _telefone(valor, obrigatorio=True):
    if not _texto(valor) and not obrigatorio:
        return ""
    n = re.sub(r"[\s().-]", "", _texto(valor))
    n = re.sub(r"^(\+|00)?258(?=\d{9}$)", "", n)
    if not re.fullmatch(r"8\d{8}|\+\d{8,15}", n):
        frappe.throw(_("Contacto: escreva os 9 números do telemóvel (ex.: 84 123 4567)."))
    return n


def _familia(f, para_mim):
    contactos = [_telefone(f.get("contacto")), _telefone(f.get("contacto2"), obrigatorio=False)]
    out = {
        "contacto": "/".join(dict.fromkeys(c for c in contactos if c)),
        "residencia": _texto(f.get("residencia")),
        "nome_do_pai": _nome(f.get("pai"), _("Nome do pai"), obrigatorio=False, completo=False),
        "nome_da_mae": _nome(f.get("mae"), _("Nome da mãe"), obrigatorio=False, completo=False),
    }
    if not para_mim:
        out["encarregado"] = _nome(f.get("nome"), _("Encarregado"))
        if f.get("relacao") == "Pai":
            out.update(nome_do_pai=out["encarregado"], contacto_do_pai=contactos[0])
        elif f.get("relacao") == "Mãe":
            out.update(nome_da_mae=out["encarregado"], contacto_da_mae=contactos[0])
    return out


def idade_em_anos(nascimento):
    n, h = getdate(nascimento), getdate(today())
    return h.year - n.year - ((h.month, h.day) < (n.month, n.day))


def _pessoa(p):
    nome = _nome(p.get("nome"), _("Nome do catecúmeno"))
    if p.get("sexo") not in ("Masculino", "Feminino"):
        frappe.throw(_("{0}: indique o sexo.").format(nome))
    nascimento = None
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(p.get("nascimento") or "")):
        try:
            nascimento = date.fromisoformat(p["nascimento"])
        except ValueError:
            nascimento = None
    if not nascimento or date_diff(today(), nascimento) < 365 or idade_em_anos(nascimento) > 110:
        frappe.throw(_("{0}: verifique a data de nascimento.").format(nome))
    idade = idade_em_anos(nascimento)

    transferencia = bool(p.get("transferencia"))
    paroquia = _texto(p.get("paroquia")) if transferencia else ""
    if transferencia and not paroquia:
        frappe.throw(_("{0}: indique a paróquia que frequentava.").format(nome))
    frequentava = _texto(p.get("fase")) if transferencia else ""
    if frequentava and not frappe.db.exists("Fase", frequentava):
        frequentava = ""
    if transferencia:
        fase = sugerir_proxima_fase(frequentava).get("fase") if frequentava else None
    else:
        fase = buscar_fase_por_idade(idade).get("fase")
    return {
        "nome_completo": nome, "sexo": p["sexo"], "data_de_nascimento": str(nascimento), "idade": idade,
        "nova_inscricao": 0 if transferencia else 1, "transferencia": 1 if transferencia else 0,
        "paroquia_que_frequentava": paroquia, "fase_que_frequentava": frequentava or None, "fase": fase,
        "baptismo": 1 if p.get("baptismo") else 0, "eucaristia": 1 if p.get("eucaristia") else 0,
        "crisma": 1 if p.get("crisma") else 0,
    }
