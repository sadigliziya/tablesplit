<script lang="ts">
	import { BRAND_NAME } from '#lib/config/brand.js';
</script>

<svelte:head><title>Datenschutz — {BRAND_NAME}</title></svelte:head>

<h1>Datenschutzhinweise</h1>
<p>
	Vorlage. Sie beschreibt, welche Daten die Software technisch verarbeitet. Rechtsgrundlagen,
	Speicherfristen und Formulierungen müssen anwaltlich geprüft werden.
</p>

<h2>Verantwortliche Stelle</h2>
<p>[Name und Anschrift wie im Impressum], E-Mail: [Datenschutz-Kontakt]</p>

<h2>Welche Daten verarbeitet werden</h2>
<ul>
	<li>
		<strong>Pilot-Warteliste:</strong> Name des Restaurants, Stadt, genutzte Kasse (optional), E-Mail-Adresse,
		Sprache und Zeitpunkt der Einwilligung. Zweck: Kontaktaufnahme wegen eines Pilotprojekts. Grundlage
		nach Entwurf: Einwilligung (Art. 6 Abs. 1 lit. a DSGVO), jederzeit widerrufbar.
	</li>
	<li>
		<strong>Gäste am Tisch:</strong> ein frei gewählter Anzeigename, die gewählten Positionen und der
		Zahlungsstatus. Kein Konto, keine App. Kartendaten gibt der Gast direkt bei Stripe ein; sie erreichen
		unsere Server nicht. Eine E-Mail-Adresse für den Beleg ist freiwillig.
	</li>
	<li>
		<strong>Restaurant-Dashboard:</strong> E-Mail-Adresse für die Anmeldung per Einmalcode, Restaurant-
		und Tischdaten, Rechnungen und Zahlungen.
	</li>
	<li>
		<strong>Missbrauchsschutz:</strong> zur Begrenzung von Anfragen wird ein Hash der IP-Adresse gespeichert,
		nicht die IP-Adresse selbst.
	</li>
	<li>
		<strong>Speicher im Browser:</strong> Sprache, Anmeldesitzung und ein Gast-Token für den aktuellen
		Tisch (localStorage / sessionStorage). Keine Analyse- oder Werbe-Cookies.
	</li>
</ul>

<h2>Dienstleister (Auftragsverarbeitung zu prüfen)</h2>
<ul>
	<li>Supabase (Datenbank, Anmeldung, Funktionen) — Region Frankfurt (eu-central-1).</li>
	<li>Vercel (Auslieferung der Website) — Anbieter mit Sitz in den USA.</li>
	<li>
		Stripe (Zahlungsabwicklung). Das Restaurant ist Händler und hat einen eigenen Vertrag mit
		Stripe; die Plattform hält keine Gelder.
	</li>
</ul>

<h2>Rechte der betroffenen Personen</h2>
<p>
	Auskunft, Berichtigung, Löschung, Einschränkung, Datenübertragbarkeit, Widerspruch, Widerruf von
	Einwilligungen und Beschwerde bei einer Aufsichtsbehörde. [Zuständige Aufsichtsbehörde eintragen.]
</p>

<h2>Offene Fragen für die rechtliche Prüfung</h2>
<ul>
	<li>
		Rollenverteilung: Ist die Plattform für Gastdaten Auftragsverarbeiterin der Restaurants oder
		gemeinsam Verantwortliche? Wer ist Verantwortlicher gegenüber Stripe?
	</li>
	<li>Grundlage und Absicherung der Übermittlung in die USA (Vercel, ggf. Stripe).</li>
	<li>
		Speicherfristen für Zahlungsdaten mit Blick auf handels- und steuerrechtliche Aufbewahrung.
	</li>
	<li>Ist für Anmelde- und Gast-Token im Browser ein Hinweis nach § 25 TDDDG ausreichend?</li>
</ul>
