import { Config } from "@remotion/cli/config";

Config.setVideoImageFormat("jpeg");
Config.setJpegQuality(98);
Config.setCodec("h264");
Config.setCrf(15);
Config.setPixelFormat("yuv420p");
Config.setColorSpace("bt709");
