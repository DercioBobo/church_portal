// Troca de Turma — scripts de formulário
// (antes eram Client Scripts no browser; mesma ordem em que o Frappe os carregava)

// ── TC Filter activo ──────────────────────────────────────────────────────

// Client Script - Troca de Turma
frappe.ui.form.on("Troca de Turma", {
    onload: function(frm) {
        frm.set_query("nova_turma", function() {
            const filters = { status: "Activo" };
            if (frm.doc.turma_actual) filters.name = ["!=", frm.doc.turma_actual];   // a actual não
            return { filters };
        });
        // Só se troca quem já tem turma (os outros alocam-se em "Alocar Turma" no catecúmeno)
        frm.set_query("catecumeno", () => ({
            filters: { status: ["in", ["Activo", "Pendente"]], turma: ["is", "set"] },
        }));
    }
});
