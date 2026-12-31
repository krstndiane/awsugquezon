import { App } from 'aws-cdk-lib';
import { buildApp } from './build-app.ts';
import { readSettings } from './config.ts';

buildApp(new App(), readSettings(process.env)).synth();
