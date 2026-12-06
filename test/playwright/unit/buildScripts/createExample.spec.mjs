import fs                from 'fs-extra';
import os                from 'os';
import path              from 'path';
import {test, expect}    from '@playwright/test';
import {generateExample} from '../../../../buildScripts/create/example.mjs';
import {spawnSync}       from 'node:child_process';
import {fileURLToPath}   from 'node:url';

test.describe('buildScripts/create/example.mjs depth-aware relative paths', () => {
    let tmpDir;

    test.beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-create-example-'));
    });

    test.afterEach(() => {
        if (tmpDir && fs.existsSync(tmpDir)) {
            fs.removeSync(tmpDir);
        }
    });

    test('computes 3-level relative rootPrefix and 2-level examplesPrefix for 2-segment class names', () => {
        const folder = generateExample('Neo.button.Base', tmpDir),
            indexHtml = fs.readFileSync(path.join(folder, 'index.html'), 'utf8'),
            neoConfig = JSON.parse(fs.readFileSync(path.join(folder, 'neo-config.json'), 'utf8')),
            mainCont = fs.readFileSync(path.join(folder, 'MainContainer.mjs'), 'utf8');

        expect(folder).toBe(path.join(tmpDir, 'examples', 'button', 'base'));
        expect(indexHtml).toContain('<script src="../../../src/MicroLoader.mjs" type="module"></script>');
        expect(indexHtml.trim().endsWith('</html>')).toBe(true);
        expect(neoConfig.appPath).toBe('examples/button/base/app.mjs');
        expect(neoConfig.basePath).toBe('../../../');
        expect(mainCont).toContain("import ConfigurationViewport from '../../ConfigurationViewport.mjs';");
        expect(mainCont).toContain("import NumberField           from '../../../src/form/field/Number.mjs';");
        expect(mainCont).toContain("import Base               from '../../../src/button/Base.mjs';");
    });

    test('computes 4-level relative rootPrefix and 3-level examplesPrefix for 3-segment class names', () => {
        const folder    = generateExample('Neo.form.field.Text', tmpDir),
          indexHtml = fs.readFileSync(path.join(folder, 'index.html'), 'utf8'),
          neoConfig = JSON.parse(fs.readFileSync(path.join(folder, 'neo-config.json'), 'utf8')),
          mainCont  = fs.readFileSync(path.join(folder, 'MainContainer.mjs'), 'utf8');
        expect(folder).toBe(path.join(tmpDir, 'examples', 'form', 'field', 'text'));
        expect(indexHtml).toContain('<script src="../../../../src/MicroLoader.mjs" type="module"></script>');
        expect(indexHtml.trim().endsWith('</html>')).toBe(true);
        expect(neoConfig.appPath).toBe('examples/form/field/text/app.mjs');
        expect(neoConfig.basePath).toBe('../../../../');
        expect(mainCont).toContain("import ConfigurationViewport from '../../../ConfigurationViewport.mjs';");
        expect(mainCont).toContain("import NumberField           from '../../../../src/form/field/Number.mjs';");
        expect(mainCont).toContain("import Text               from '../../../../src/form/field/Text.mjs';");
    });
    test('should reject generation when a scaffold file already exists', () => {
        const classFolder = path.join(tmpDir, 'examples', 'button', 'base');

        fs.mkdirpSync(classFolder);

        const existingFile = path.join(classFolder, 'MainContainer.mjs');

        fs.writeFileSync(existingFile, 'Original developer content');

        expect(() => {
            generateExample('Neo.button.Base', tmpDir);
        }).toThrow(existingFile);
        expect(fs.readFileSync(existingFile, 'utf8'))
            .toBe('Original developer content');
            expect(fs.existsSync(path.join(classFolder, 'app.mjs'))).toBe(false);
expect(fs.existsSync(path.join(classFolder, 'index.html'))).toBe(false);
expect(fs.existsSync(path.join(classFolder, 'neo-config.json'))).toBe(false);
    });
    test('should report all collisions when generating an existing example', () => {
        const classFolder = generateExample('Neo.button.Base', tmpDir);

        const files = [
            'app.mjs',
            'index.html',
            'neo-config.json',
            'MainContainer.mjs'
        ];

        const originalContents = new Map();

        for (const file of files) {
            const filePath = path.join(classFolder, file);

            originalContents.set(filePath, fs.readFileSync(filePath, 'utf8'));
        }
        let error;

        try {
            generateExample('Neo.button.Base', tmpDir);
        } catch (e) {
            error = e;
        }
        expect(error).toBeInstanceOf(Error);

        for (const file of files) {
            const filePath = path.join(classFolder, file);

            expect(error.message).toContain(filePath);

            expect(fs.readFileSync(filePath, 'utf8'))
                .toBe(originalContents.get(filePath));
        }
    });

    test('should allow generation when unrelated files exist', () => {
        const classFolder = path.join(tmpDir, 'examples', 'button', 'base');

        fs.mkdirpSync(classFolder);

        const unrelatedFile = path.join(classFolder, 'notes.txt');

        fs.writeFileSync(unrelatedFile, 'My personal notes');
        const result = generateExample('Neo.button.Base', tmpDir);
        expect(result).toBe(classFolder);
        expect(fs.readFileSync(unrelatedFile, 'utf8'))
            .toBe('My personal notes');

        const files = [
            'app.mjs',
            'index.html',
            'neo-config.json',
            'MainContainer.mjs'
        ];

        for (const file of files) {
            expect(fs.existsSync(path.join(classFolder, file))).toBe(true);
        }
    });
    test('should exit with a nonzero status when scaffold files already exist', () => {
        const classFolder = generateExample('Neo.button.Base', tmpDir);

        const scriptPath = fileURLToPath(
            new URL('../../../../buildScripts/create/example.mjs', import.meta.url)
        );

        const files = [
            'app.mjs',
            'index.html',
            'neo-config.json',
            'MainContainer.mjs'
        ];

        const originalContents = new Map();

        for (const file of files) {
            const filePath = path.join(classFolder, file);

            originalContents.set(filePath, fs.readFileSync(filePath, 'utf8'));
        }
        const result = spawnSync(
            process.execPath,
            [scriptPath, '--className', 'Neo.button.Base'],
            {
                cwd: tmpDir,
                encoding: 'utf8'
            }
        );
        expect(result.error).toBeUndefined();
        expect(result.status).not.toBeNull();
        expect(result.status).not.toBe(0);

        for (const file of files) {
            const filePath = path.join(classFolder, file);

            expect(result.stderr).toContain(filePath);

            expect(fs.readFileSync(filePath, 'utf8'))
                .toBe(originalContents.get(filePath));
        }
    });

});