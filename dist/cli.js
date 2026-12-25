#!/usr/bin/env node
import {
  createProgram
} from "./chunk-OJCFLADM.js";
import "./chunk-ECRVBJKY.js";
import "./chunk-M7L67DKW.js";
import "./chunk-RRYWWZZB.js";
import "./chunk-QNEUTXM7.js";
import "./chunk-VM2K73ZW.js";
import "./chunk-XXQUL2N3.js";
import "./chunk-KKCGTIWD.js";
import "./chunk-7J4OZNAP.js";
import "./chunk-DKM4D74U.js";
import "./chunk-SV7ETQAB.js";
import "./chunk-IK4YS5DS.js";
import "./chunk-TWOWKS6O.js";
import "./chunk-UQOTN6AX.js";
import "./chunk-D4XEW6AN.js";
import "./chunk-PHVJBVSJ.js";
import "./chunk-M74NDRJI.js";
import "./chunk-T2BRGQ4L.js";
import "./chunk-WW76C24A.js";
import "./chunk-MV6HLSMI.js";
import "./chunk-6GXTQRCF.js";
import "./chunk-I5GLGCYA.js";
import "./chunk-HRZWMCDC.js";
import "./chunk-ME3GZFT7.js";
import "./chunk-LQNATWYC.js";
import "./chunk-WWHJ2R3C.js";
import "./chunk-S5O5S42O.js";
import "./chunk-NMJNTHQG.js";
import "./chunk-RNJWG54G.js";
import "./chunk-B2AGNM2U.js";
import "./chunk-TYAINU4Q.js";
import "./chunk-YEX5NTPF.js";
import "./chunk-NJXD4YZC.js";
import "./chunk-VH4IHCUM.js";
import "./chunk-TN77SU3F.js";
import "./chunk-IF4OMWY6.js";
import "./chunk-U76EFX5G.js";

// src/cli/index.ts
process.stdout.on("error", (error) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});
createProgram().parseAsync(process.argv).catch((error) => {
  process.stderr.write(`edu: ${error instanceof Error ? error.message : String(error)}
`);
  process.exitCode = 1;
});
//# sourceMappingURL=cli.js.map