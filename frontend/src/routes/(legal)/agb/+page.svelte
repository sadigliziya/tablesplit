<script lang="ts">
	import { BRAND_NAME } from '#lib/config/brand.js';
</script>

<svelte:head><title>AGB — {BRAND_NAME}</title></svelte:head>

<h1>Allgemeine Geschäftsbedingungen</h1>
<p>
	Vorlage für die Nutzung durch Restaurants (Geschäftskunden). Es gibt noch keinen kostenpflichtigen
	Vertrag: das MVP läuft im Stripe-Testmodus und verarbeitet keine echten Zahlungen.
</p>

<h2>Gliederung (zu erstellen)</h2>
<ul>
	<li>Geltungsbereich: ausschließlich Unternehmer im Sinne von § 14 BGB.</li>
	<li>Leistungsbeschreibung: QR-Bezahlung und Aufteilen der Rechnung am Tisch, Dashboard.</li>
	<li>
		Zahlungsfluss: Das Restaurant ist Händler; Zahlungen laufen über das eigene Stripe-Konto des
		Restaurants (Stripe Connect, direkte Zahlungen). Die Plattform hält keine Gelder und erhält eine
		Plattformgebühr.
	</li>
	<li>
		Preise und Abrechnung der Plattformgebühr: [noch festzulegen, Hypothesen siehe Pilotphase].
	</li>
	<li>
		Pflichten des Restaurants: Buchung jeder Zahlung in der eigenen TSE-gesicherten Kasse,
		Belegausgabe, Umgang mit Trinkgeld.
	</li>
	<li>Verfügbarkeit, Haftung, Laufzeit und Kündigung.</li>
	<li>Datenschutz und Auftragsverarbeitungsvertrag.</li>
</ul>

<h2>Offene Fragen für die rechtliche und steuerliche Prüfung</h2>
<ul>
	<li>
		Fallen die Vermittlung bzw. die Plattformgebühr unter zahlungsaufsichtsrechtliche
		Erlaubnispflichten (ZAG), wenn die Gelder ausschließlich über Stripe an das Restaurant fließen?
	</li>
	<li>Haftungsbegrenzung bei Ausfall während des Bezahlvorgangs.</li>
	<li>Umsatzsteuerliche Behandlung der Plattformgebühr (Steuerberatung).</li>
</ul>
