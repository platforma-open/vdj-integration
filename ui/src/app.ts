import { isJsonEqual } from "@milaboratories/helpers";
import {
  datasetPairKey,
  pairFactsOf,
  platforma,
} from "@platforma-open/milaboratories.vdj-integration.model";
import { plRefsEqual } from "@platforma-sdk/model";
import { defineAppV3 } from "@platforma-sdk/ui-vue";
import { computed, watch } from "vue";
import MainPage from "./pages/MainPage.vue";

export const sdkPlugin = defineAppV3(platforma, (app) => {
  app.model.data.customBlockLabel ??= "";

  syncSubtitleLabel(app.model);
  syncPairFacts(app.model);

  return {
    progress: () => false,
    routes: {
      "/": () => MainPage,
    },
  };
});

export const useApp = sdkPlugin.useApp;

type AppModel = ReturnType<typeof useApp>["model"];

function syncSubtitleLabel(model: AppModel) {
  // The picked entry's label as the selector shows it: the subset's when one is picked (its
  // label already carries the dataset as a prefix), else the dataset's.
  const findLabel = (
    ref: typeof model.data.targetRef,
    filter: typeof model.data.targetFilterRef,
    options: typeof model.outputs.targetOptions,
  ) => {
    if (!ref) return undefined;
    const option = options?.find((o) => plRefsEqual(o.primary.ref, ref, true));
    const filterLabel =
      filter && option?.filters?.find((f) => plRefsEqual(f.ref, filter, true))?.label;
    return filterLabel ?? option?.primary.label;
  };

  // "" until both datasets are picked; undefined while a picked one is not resolved yet.
  const subtitleLabel = computed<string | undefined>(() => {
    if (!model.data.targetRef || !model.data.referenceRef) return "";
    const targetLabel = findLabel(
      model.data.targetRef,
      model.data.targetFilterRef,
      model.outputs.targetOptions,
    );
    const referenceLabel = findLabel(
      model.data.referenceRef,
      model.data.referenceFilterRef,
      model.outputs.referenceOptions,
    );
    if (targetLabel === undefined || referenceLabel === undefined) return undefined;
    return `${targetLabel} ↔ ${referenceLabel}`;
  });

  watch(
    subtitleLabel,
    (label) => {
      if (label !== undefined && label !== model.data.subtitleLabel)
        model.data.subtitleLabel = label;
    },
    { immediate: true },
  );
}

/**
 * Keep `data.pairFacts` in step with what the result pool says about the picked pair: `argsIssues`
 * reads only data, and keeps Run off when the pair cannot be matched.
 *
 * A copy taken when the user picks a dataset would not do: the pair's region options arrive after
 * the pick. Written only for the picked pair and only on a change, so every client writes the same
 * value once. The facts never reach args, and nothing they are computed from reads them back.
 */
function syncPairFacts(model: AppModel) {
  // undefined while nothing is picked, or the options still describe a previous pair.
  const facts = computed(() => {
    const { targetRef, referenceRef } = model.data;
    const options = model.outputs.featureOptionsByType;
    if (!targetRef || !referenceRef || options === undefined) return undefined;
    if (options.forDatasets !== datasetPairKey(targetRef, referenceRef)) return undefined;
    return pairFactsOf(options);
  });

  // Watched by content: the SDK patches outputs in place. The stored copy is watched too, so a
  // stale one someone else writes is put right while the block is open; once it matches, the
  // write below is skipped and nothing fires again.
  watch(
    () => JSON.stringify([facts.value ?? null, model.data.pairFacts ?? null]),
    () => {
      const next = facts.value;
      if (next === undefined) return;
      if (model.data.pairFacts !== undefined && isJsonEqual(model.data.pairFacts, next)) return;
      model.data.pairFacts = next;
    },
    { immediate: true },
  );
}
