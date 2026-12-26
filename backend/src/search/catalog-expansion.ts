import type { QueryPlan } from "./types";

// High-frequency occupational terms. Multi-word queries and ambiguous matches
// are left intact for the full-query translation provider.
const occupations = [
	["accountant", "бухгалтер", "contabilista", "contador", "comptable"],
	["architect", "архитектор", "arquiteto", "arquitecto", "architecte"],
	["carpenter", "плотник", "carpinteiro", "carpintero", "charpentier"],
	["designer", "дизайнер", "diseñador"],
	["developer", "разработчик", "desenvolvedor", "desarrollador", "développeur"],
	["electrician", "электрик", "eletricista", "electricista", "électricien"],
	["engineer", "инженер", "engenheiro", "ingeniero", "ingénieur"],
	["mechanic", "механик", "mecânico", "mecánico", "mécanicien"],
	["painter", "маляр", "pintor", "peintre"],
	["photographer", "фотограф", "fotógrafo", "photographe"],
	["plumber", "сантехник", "canalizador", "encanador", "fontanero", "plombier"],
	["programmer", "программист", "programador", "programmeur"],
	["teacher", "учитель", "professor", "profesor", "enseignant"],
	["translator", "переводчик", "tradutor", "traductor", "traducteur"],
	["welder", "сварщик", "soldador", "soudeur"],
];
function distance(a: string, b: string) {
	let row = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const next = [i];
		for (let j = 1; j <= b.length; j++)
			next.push(
				Math.min(
					(next[j - 1] ?? 0) + 1,
					(row[j] ?? 0) + 1,
					(row[j - 1] ?? 0) + Number(a[i - 1] !== b[j - 1]),
				),
			);
		row = next;
	}
	return row[b.length] ?? Infinity;
}
export function localCatalogExpansion(plan: QueryPlan) {
	const term = plan.normalized.toLowerCase();
	if (!/^\p{L}{5,24}$/u.test(term)) return null;
	let best = term.length >= 9 ? 2 : term.length >= 7 ? 1 : 0;
	let match: { english: string; corrected: string } | undefined;
	let ambiguous = false;
	for (const [english, ...aliases] of occupations) {
		if (!english) continue;
		for (const corrected of aliases) {
			if (
				corrected[0] !== term[0] ||
				Math.abs(term.length - corrected.length) > best
			)
				continue;
			const edits = distance(term, corrected);
			if (edits > best) continue;
			if (match && edits === best) {
				if (english !== match.english) ambiguous = true;
				continue;
			}
			best = edits;
			ambiguous = false;
			match = { english, corrected };
		}
	}
	if (!match || ambiguous) return null;
	return {
		model: "catalog-glossary-v1",
		plan: {
			...plan,
			translations: [match.english],
			synonyms: term === match.corrected ? [] : [match.corrected],
		},
	};
}
