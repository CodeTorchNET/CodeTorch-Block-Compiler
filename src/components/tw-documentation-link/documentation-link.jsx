import React from 'react';
import PropTypes from 'prop-types';

const HELP_ARTICLE_URL = 'https://help.codetorch.net/articles/editor-settings';

const DocumentationLink = ({children}) => (
    <a
        href={HELP_ARTICLE_URL}
        target="_blank"
        rel="noopener noreferrer"
    >
        {children}
    </a>
);
DocumentationLink.propTypes = {
    slug: PropTypes.string,
    children: PropTypes.node
};

export default DocumentationLink;
