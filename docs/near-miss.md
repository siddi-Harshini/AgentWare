# The invoice column that wasn't there

[View the live website](https://last-good-agentware.vercel.app/) · [Watch the local agent repair an import](https://last-good-agentware.vercel.app/unattended.webm)

A vendor can break an overnight invoice import without changing a single invoice. Rename `amount` to `invoice_total` and the money is still there, but the importer no longer knows where to look. Last Good, built for the Hackathon Raptors [Agentware](https://agentwarehack.com/) Developer Workflow track, watches for files like this and repairs their column mappings.

In an early local test, the model proposed a source column name that wasn't in the file. It was a plausible answer to the wrong question: what *would* someone call this column? The importer needed an answer to a much narrower question: which of these five columns is it? No money moved; this was a test with synthetic invoices. But it exposed a bad assumption: a well-formed mapping isn't necessarily a mapping of the file in front of you.

The fix was to give the model less freedom. It now chooses source names from the actual header row. Before anything is published, a separate verifier checks that each source column is used exactly once and that every output cell matches its mapped input.

That still leaves a harder question: does the column mean what the model thinks it means? In the [recorded approval case](../evaluation/live-results.json), the model chose `settlement_date` for `due_date`. Both can hold a valid date, but when an invoice was settled isn't necessarily when it was due. That proposal used five real but unfamiliar headers. Last Good kept the proposed mapping for the operator and wrote no CSV.

The [recorded watcher run](../evaluation/watcher-results.json) shows what that buys us. A file arrived, local Ollama proposed `payment_due` for `due_date`, and the agent published [three synthetic invoices](../evaluation/watcher-verified.csv) with all 15 cells preserved. Delivering the identical file again produced no second output. Those are results from a real local run, not an official Trap Pack score.

The part worth leaving on overnight isn't a model that always guesses right. It's an importer that can reject a guess without changing an invoice.

Thanks to [FileClerk](https://fileclerk.co.uk/) for sponsoring the Agentware Near Miss write-up awards.
