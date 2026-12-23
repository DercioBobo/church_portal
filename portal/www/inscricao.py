import json

import frappe

from portal.catequese.inscricao_online import config

no_cache = 1
sitemap = 0


def get_context(context):
    dados = config()
    # Coordenador com sessão iniciada (modo balcão): os POST precisam do token
    dados["csrf"] = ""
    if frappe.session.user != "Guest":
        from frappe.sessions import get_csrf_token

        dados["csrf"] = get_csrf_token()
        frappe.db.commit()
    context.no_cache = 1
    # "<" escapado: nenhum texto das definições consegue fechar o <script>
    context.dados = json.dumps(dados, default=str).replace("<", "\\u003c")
