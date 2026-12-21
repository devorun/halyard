// Reached only if somebody imports a wallet module Halyard leaves out (package.json "overrides").
throw new Error("This wallet dependency is not installed in Halyard: see docs/SPIKE.md, section 12");
