# @haraka/bulk-inject

Bulk HTTP injection for Haraka v4 (`haraka-suite`): `POST /api/v1/inject` renders one template for many recipients and
queues each recipient's copy.

## Templates

`template_dialect: handlebars` (the default) takes the Handlebars subset Amazon SES and KumoMTA templates use, so SES
templates work unchanged. Our own interpreter walks the template; it never compiles it to JavaScript.

| Construct | Notes |
| --- | --- |
| `{{name}}`, `{{a.b.c}}`, `{{a.[b c]}}`, `{{../x}}`, `{{this}}`, `{{.}}` | HTML-escaped in the HTML part |
| `{{{raw}}}`, `{{&raw}}` | never escaped |
| `{{#if x}}`, `{{else if y}}`, `{{else}}`, `{{#unless x}}` | Handlebars truthiness: `0`, `''`, `[]` are false |
| `{{#each list}}` with `{{this}}`, `@index`, `@key`, `@first`, `@last`, `{{else}}` | arrays and objects |
| `{{#with x}}`, `{{#list}}`/`{{^list}}` sections, `@root` | |
| `{{! comment }}`, `{{!-- comment --}}`, `\{{literal}}`, `~` whitespace control | standalone lines as Handlebars |

Helpers, partials, literals and block parameters (`as |x|`) are refused. Lookups read own properties only, so
`{{constructor}}` and `{{__proto__}}` find nothing. A render stops past `max_message_size` characters of output or
`template_iterations` loop turns; a template nesting blocks deeper than `template_depth` is refused.
`template_dialect: static` sends the text as it is.

## Licence

MIT. The conformance tests hold cases of the Handlebars spec (MIT) with the output Handlebars renders.
