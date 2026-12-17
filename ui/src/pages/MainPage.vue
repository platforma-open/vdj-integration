<script setup lang="ts">
import strings from "@milaboratories/strings";
import type { MatchingMode } from "@platforma-open/milaboratories.vdj-integration.kind";
import { IDENTITY_RANGE } from "@platforma-open/milaboratories.vdj-integration.kind";
import {
  budgetText,
  comparedLengths,
  datasetPairKey,
  defaultIdentity,
  defaultSubtitle,
  geneNamesWarning,
  noMatchHint,
  pairFactsOf,
  pairIssues,
  sideSummary,
  skippedNotice,
} from "@platforma-open/milaboratories.vdj-integration.model";
import type { DatasetSelection, PlRef } from "@platforma-sdk/model";
import { createDatasetSelection, createPrimaryRef } from "@platforma-sdk/model";
import {
  PlAccordionSection,
  PlAlert,
  PlAgDataTableV2,
  PlBlockPage,
  PlBtnGhost,
  PlBtnGroup,
  PlCheckbox,
  PlDatasetSelector,
  PlDropdown,
  PlMaskIcon24,
  PlNumberField,
  PlSectionSeparator,
  PlSlideModal,
  PlTooltip,
  usePlDataTableSettingsV2,
} from "@platforma-sdk/ui-vue";
import { computed, ref, watch } from "vue";
import { useApp } from "../app";

const app = useApp();

// Each selector picks a dataset, or a dataset narrowed by one of its subset columns. Clearing it
// clears both.
const selectionOf = (side: "target" | "reference") =>
  computed<DatasetSelection | undefined>({
    get: () => {
      const ref: PlRef | undefined = app.model.data[`${side}Ref`];
      if (ref === undefined) return undefined;
      return createDatasetSelection(createPrimaryRef(ref, app.model.data[`${side}FilterRef`]));
    },
    set: (selection) => {
      app.model.data[`${side}Ref`] = selection?.primary.column;
      app.model.data[`${side}FilterRef`] = selection?.primary.filter;
    },
  });
const targetSelection = selectionOf("target");
const referenceSelection = selectionOf("reference");

const settingsOpen = ref(
  app.model.data.targetRef === undefined || app.model.data.referenceRef === undefined,
);

watch(
  () => app.model.outputs.isRunning,
  (isRunning) => {
    if (isRunning) {
      settingsOpen.value = false;
    }
  },
);

// The selected target + reference pair, in the form the model tags its options with.
const datasetPair = computed(() => {
  const { targetRef, referenceRef } = app.model.data;
  return targetRef && referenceRef ? datasetPairKey(targetRef, referenceRef) : undefined;
});

// The server-computed map of options for both alphabets, only when it was computed for the
// selected datasets: right after a dataset change the previous pair's map is still there.
const currentOptionsByType = computed(() => {
  const byType = app.model.outputs.featureOptionsByType;
  return byType !== undefined && byType.forDatasets === datasetPair.value ? byType : undefined;
});

// Feature options for the currently selected sequence type, derived locally
// from a single server-computed map of options for both alphabets. This
// avoids a server round-trip when toggling sequence type. `undefined` while they
// are computed, which puts the dropdown in its loading state.
const featureOptions = computed(() => {
  if (datasetPair.value === undefined) return [];
  return currentOptionsByType.value?.[app.model.data.sequenceType];
});

// Auto-select the first observed feature whenever the options for the current
// sequence type change, or when the current selection becomes invalid. An imputed
// feature is never picked here, only by the user. Nothing is touched while the
// options are computed, so reopening the block keeps the choice.
// Watched by content: the SDK patches outputs in place.
watch(
  () => JSON.stringify(featureOptions.value ?? null),
  () => {
    const options = featureOptions.value;
    if (options === undefined) return;
    const current = app.model.data.feature;
    if (current && options.some((o) => o.value === current)) return;
    app.model.data.feature = options.find((o) => !o.imputed)?.value;
  },
  { immediate: true },
);

// After a run: genes must match, but the datasets share no V or no J gene name.
const genesWarning = computed(() =>
  geneNamesWarning(app.model.outputs.matchStats, app.model.data.useGeneMatching),
);

// Why the picked pair cannot be matched with the current settings, from the live options: the
// same reasons keep Run off (the model's argsIssues, from the copy in data). Nothing while the
// options are computed.
const issues = computed(() => {
  const byType = currentOptionsByType.value;
  if (byType === undefined) return undefined;
  const { sequenceType, feature, useGeneMatching } = app.model.data;
  return pairIssues(pairFactsOf(byType), { sequenceType, feature, useGeneMatching });
});

// Auto-detect sequence type: prefer nucleotide, else amino acid when only it has shared regions.
// Only after the user picks
// a new target or reference, once the options for that pair arrive, so reopening the block
// or applying a template keeps the stored choice.
const detectSequenceTypeFor = ref<string | undefined>();
watch(datasetPair, (pair) => {
  detectSequenceTypeFor.value = pair;
});
watch([detectSequenceTypeFor, () => JSON.stringify(currentOptionsByType.value ?? null)], () => {
  const byType = currentOptionsByType.value;
  if (byType === undefined || byType.forDatasets !== detectSequenceTypeFor.value) return;
  if (byType.nucleotide.length > 0) app.model.data.sequenceType = "nucleotide";
  else if (byType.aminoacid.length > 0) app.model.data.sequenceType = "aminoacid";
  detectSequenceTypeFor.value = undefined;
});

// Exact unless the user asks for close matches: blocks saved before the mode have none.
const matchingMode = computed<MatchingMode>({
  get: () => app.model.data.matchingMode ?? "exact",
  set: (mode) => {
    app.model.data.matchingMode = mode;
  },
});
const matchingModeOptions = [
  { label: "Identical", value: "exact" },
  { label: "Allow substitutions", value: "fuzzy" },
];

// The identity the search will use: the user's, else the region's default.
const identityDefault = computed(() =>
  app.model.data.feature === undefined ? undefined : defaultIdentity(app.model.data.feature),
);
const identityBudget = computed(() => {
  const { feature, sequenceType, identityThreshold } = app.model.data;
  const identity = identityThreshold ?? identityDefault.value;
  if (feature === undefined || identity === undefined) return undefined;
  const compared = comparedLengths(app.model.outputs.matchStats, feature, sequenceType);
  return budgetText(identity, feature, sequenceType, compared);
});

// After a search for close matches: the sequences it skipped.
const skipped = computed(() => skippedNotice(app.model.outputs.matchStats));
// After an identical-sequences run that matched nothing: where to look next.
const noMatch = computed(() =>
  noMatchHint(app.model.outputs.matchStats, app.model.data.useGeneMatching),
);

const sequenceTypeOptions = [
  { label: "Amino acid", value: "aminoacid" },
  { label: "Nucleotide", value: "nucleotide" },
];

const tableSettings = usePlDataTableSettingsV2({
  model: () => app.model.outputs.resultsTable,
});
</script>

<template>
  <PlBlockPage
    v-model:subtitle="app.model.data.customBlockLabel"
    :subtitle-placeholder="defaultSubtitle(app.model.data)"
    title="VDJ Integration"
  >
    <template #append>
      <PlBtnGhost @click.stop="() => (settingsOpen = true)">
        Settings
        <template #append>
          <PlMaskIcon24 name="settings" />
        </template>
      </PlBtnGhost>
    </template>
    <div
      v-if="app.model.outputs.matchStats"
      style="margin-bottom: 12px; font-size: 13px; opacity: 0.7"
    >
      Target: {{ sideSummary(app.model.outputs.matchStats.target) }} &nbsp;&middot;&nbsp; Reference:
      {{ sideSummary(app.model.outputs.matchStats.reference) }}
    </div>
    <PlAlert v-if="genesWarning" type="warn" style="margin-bottom: 12px">{{
      genesWarning
    }}</PlAlert>
    <PlAlert v-if="noMatch" type="info" style="margin-bottom: 12px">{{ noMatch }}</PlAlert>
    <PlAlert v-if="skipped" type="info" style="margin-bottom: 12px">{{ skipped }}</PlAlert>
    <PlAgDataTableV2
      v-model="app.model.data.tableState"
      :settings="tableSettings"
      :not-ready-text="strings.callToActions.configureSettingsAndRun"
      :no-rows-text="strings.states.noDataAvailable"
    />
    <PlSlideModal v-model="settingsOpen" :close-on-outside-click="true" shadow>
      <template #title>Settings</template>
      <PlDatasetSelector
        v-model="targetSelection"
        :options="app.model.outputs.targetOptions"
        label="Target repertoire"
        clearable
        required
      >
        <template #tooltip>
          The dataset whose rows you want to enrich with extra information: a deep bulk repertoire,
          or a clone set from plates (Clone Annotation) to find its clones in a repertoire.
        </template>
      </PlDatasetSelector>
      <PlDatasetSelector
        v-model="referenceSelection"
        :options="app.model.outputs.referenceOptions"
        label="Reference repertoire"
        clearable
        required
      >
        <template #tooltip>
          Provides properties (paired chains, liabilities, clusters, plate measurements) that get
          carried onto matched target rows: usually a single-cell repertoire or a clone set from
          plates.
        </template>
      </PlDatasetSelector>
      <PlBtnGroup
        v-model="app.model.data.sequenceType"
        label="Sequence type"
        :options="sequenceTypeOptions"
        compact
      >
        <template #tooltip>
          Nucleotide is more precise. Switch to amino acid only when one of the datasets has no
          nucleotide information — for example, an amino-acid-only dataset brought in through the
          Import VDJ Data block.
        </template>
      </PlBtnGroup>
      <PlDropdown
        v-model="app.model.data.feature"
        :options="featureOptions"
        label="Matching region"
        :disabled="!app.model.data.targetRef || !app.model.data.referenceRef"
      >
        <template #tooltip>
          Rows match on this region's sequence, identical or close as set below; the rest of the
          molecule is not compared, so a match is not proof of the same molecule outside it.
          VDJRegion is most precise; CDR3 yields more matches at lower specificity. Only regions
          both datasets have appear here. Against a clone set numbered by a scheme, such as Clone
          Annotation's, only regions whose borders the block can even out appear: CDR3 drops MiXCR's
          extra codon at each end, and the whole domain is offered against MiXCR Clonotyping only.
          These cuts hold for MiXCR's built-in gene library; with a library of the user's own, the
          borders may sit elsewhere and the region match nothing, which the block cannot see. Two
          clone sets numbered by different schemes are matched on the whole domain only. A region
          filled in from the germline is marked "(imputed)" and is never picked automatically.
        </template>
      </PlDropdown>
      <PlAlert v-if="issues?.region" type="warn">{{ issues.region }}</PlAlert>
      <PlCheckbox v-model="app.model.data.useGeneMatching">
        Require matching V and J genes
        <PlTooltip class="info" position="top">
          <template #tooltip>
            Turn off only when the two datasets use different V/J gene naming conventions — for
            example, a dataset brought in through the Import VDJ Data block, which preserves the
            source pipeline's original gene names.
          </template>
        </PlTooltip>
      </PlCheckbox>
      <PlAlert v-for="message in issues?.genes ?? []" :key="message" type="warn">
        {{ message }}
      </PlAlert>
      <PlBtnGroup
        v-model="matchingMode"
        label="Sequences match when"
        :options="matchingModeOptions"
        compact
      >
        <template #tooltip>
          Identical: the region's sequence is the same letter for letter. Allow substitutions: it
          may also differ in a few letters, up to the identity below, such as a read with a
          base-call error. A close match may as well be a somatic mutant of the clone, a different
          member of its family. Insertions and deletions are not searched for. Each match shows its
          number of differences on this region, not outside it. Clonotypes with two chains match on
          either chain and show the closer chain's count: 0 means one chain is the same, while the
          other may differ in any number of letters.
        </template>
      </PlBtnGroup>
      <template v-if="matchingMode === 'fuzzy'">
        <PlNumberField
          v-model="app.model.data.identityThreshold"
          label="Identity"
          :placeholder="identityDefault === undefined ? '' : `${identityDefault} by default`"
          :minValue="IDENTITY_RANGE.min"
          :maxValue="IDENTITY_RANGE.max"
          :step="0.01"
          clearable
        >
          <template #tooltip>
            The share of the region's letters that must agree, between {{ IDENTITY_RANGE.min }} and
            {{ IDENTITY_RANGE.max }}; 1 lets only identical sequences match. The default lets one
            substitution through on a typical nucleotide length of the region (three on the whole
            domain). Amino-acid sequences are a third as long, so it may let none through: the line
            below says what it allows. Clear the field to use it.
          </template>
        </PlNumberField>
        <div v-if="identityBudget" style="font-size: 13px; opacity: 0.7">
          {{ identityBudget }}
        </div>
      </template>
      <PlAccordionSection label="Advanced Settings">
        <PlSectionSeparator>Resource Allocation</PlSectionSeparator>
        <PlNumberField
          v-model="app.model.data.mem"
          label="Memory (GiB)"
          :minValue="1"
          :step="1"
          :maxValue="1012"
        >
          <template #tooltip> Sets the amount of memory to use for the computation. </template>
        </PlNumberField>
        <PlNumberField
          v-model="app.model.data.cpu"
          label="CPU (cores)"
          :minValue="1"
          :step="1"
          :maxValue="128"
        >
          <template #tooltip> Sets the number of CPU cores to use for the computation. </template>
        </PlNumberField>
      </PlAccordionSection>
    </PlSlideModal>
  </PlBlockPage>
</template>
