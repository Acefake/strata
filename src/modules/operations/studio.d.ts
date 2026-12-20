declare module "virtual:operations-studio" {
  export const Studio: import("react").ComponentType<{
    init: unknown;
    back: () => void;
    onOverview: () => void;
  }>;
}
