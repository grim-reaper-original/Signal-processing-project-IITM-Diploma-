// node:test reporter used by tests/run-all.js.
// Emits one JSON object per line for every test result and the run summary,
// so the orchestrator can classify results without parsing human output.

function errorText(error) {
    if (!error) return null;
    const cause = error.cause && error.cause !== error ? error.cause : null;
    const message = String((cause && cause.message) || error.message || error);
    return message.split('\n').slice(0, 4).join('\n');
}

export default async function* reporter(source) {
    for await (const event of source) {
        const d = event.data || {};
        if (event.type === 'test:pass' || event.type === 'test:fail') {
            yield JSON.stringify({
                event: event.type === 'test:pass' ? 'pass' : 'fail',
                kind: d.details && d.details.type ? d.details.type : 'test',
                name: d.name,
                nesting: d.nesting,
                todo: d.todo === undefined ? null : d.todo,
                skip: d.skip === undefined ? null : d.skip,
                durationMs: d.details ? d.details.duration_ms : null,
                error: event.type === 'test:fail' ? errorText(d.details && d.details.error) : null
            }) + '\n';
        } else if (event.type === 'test:summary' && d.file === undefined) {
            yield JSON.stringify({ event: 'summary', counts: d.counts, success: d.success }) + '\n';
        }
    }
}
