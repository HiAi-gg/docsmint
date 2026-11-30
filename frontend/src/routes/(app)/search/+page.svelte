<script lang="ts">
import HiaiDocsSearchHost from "#lib/hosts/HiaiDocsSearchHost.svelte";
import type { PageData } from "./$types";

const { data }: { data: PageData } = $props();
</script>

<HiaiDocsSearchHost {data} />
